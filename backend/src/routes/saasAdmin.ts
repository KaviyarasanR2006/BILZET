import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requirePlatformSuperAdmin } from '../middleware/auth.js';
import { getPlatformConfig, getTenantEntitlements } from '../lib/entitlements.js';
import { sendEmail } from '../lib/email.js';
import { isWhatsAppApiConfigured } from '../lib/whatsapp.js';
import { isRazorpayConfigured } from '../lib/razorpay.js';
import { sanitizeCsvCell } from '../lib/crypto.js';
import { recordAudit } from '../lib/audit.js';

export const saasAdminRouter = Router();
saasAdminRouter.use(requireAuth, requirePlatformSuperAdmin);

// ---- Live SaaS Revenue & Tenant KPIs ----
saasAdminRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [tenants, capturedPayments, plans] = await Promise.all([
      prisma.tenant.findMany({
        include: {
          currentPlan: { select: { code: true, name: true } },
          _count: { select: { branches: true, users: true } },
        },
      }),
      prisma.subscriptionPayment.findMany({
        where: { status: 'CAPTURED' },
        select: { baseAmount: true, gstAmount: true, totalAmount: true, paidAt: true, createdAt: true, plan: { select: { code: true } } },
      }),
      prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);

    const now = new Date();
    let trialUsers = 0;
    let activePaid = 0;
    let expiredOrDowngraded = 0;
    let suspended = 0;
    const planDist: Record<string, number> = { FREE: 0, SILVER: 0, GOLD: 0 };

    for (const t of tenants) {
      if (!t.isActive) {
        suspended++;
      } else if (t.isTrialing && t.trialEndsAt && t.trialEndsAt > now) {
        trialUsers++;
      } else if (t.subscriptionStatus === 'ACTIVE' && (!t.currentPeriodEnd || t.currentPeriodEnd > now)) {
        activePaid++;
      } else {
        expiredOrDowngraded++;
      }
      const code = t.currentPlan?.code || 'FREE';
      planDist[code] = (planDist[code] || 0) + 1;
    }

    const totalRevenue = capturedPayments.reduce((acc, p) => acc + Number(p.totalAmount), 0);
    const totalBaseRevenue = capturedPayments.reduce((acc, p) => acc + Number(p.baseAmount), 0);
    const totalGstCollected = capturedPayments.reduce((acc, p) => acc + Number(p.gstAmount), 0);

    // Monthly revenue trend (last 6 months)
    const monthBuckets = new Map<string, number>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      monthBuckets.set(d.toISOString().slice(0, 7), 0);
    }
    for (const p of capturedPayments) {
      const key = (p.paidAt ?? p.createdAt).toISOString().slice(0, 7);
      if (monthBuckets.has(key)) {
        monthBuckets.set(key, (monthBuckets.get(key) || 0) + Number(p.totalAmount));
      }
    }

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400 * 1000);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);

    const [dailySignIns, monthlySignIns, failedLogins, openTickets, dbPing] = await Promise.all([
      prisma.loginActivity.count({ where: { event: { in: ['LOGIN_SUCCESS', 'PASSWORD_LOGIN_SUCCESS', 'GOOGLE_LOGIN_SUCCESS'] }, createdAt: { gte: startOfToday } } }),
      prisma.loginActivity.count({ where: { event: { in: ['LOGIN_SUCCESS', 'PASSWORD_LOGIN_SUCCESS', 'GOOGLE_LOGIN_SUCCESS'] }, createdAt: { gte: thirtyDaysAgo } } }),
      prisma.loginActivity.count({ where: { event: { in: ['OTP_FAILED', 'PASSWORD_LOGIN_FAILED', 'GOOGLE_LOGIN_FAILED'] }, createdAt: { gte: thirtyDaysAgo } } }),
      prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    ]);
    const newSignups30d = tenants.filter((t) => t.createdAt >= thirtyDaysAgo).length;

    res.json({
      success: true,
      data: {
        kpis: {
          totalBusinesses: tenants.length,
          activeBusinesses: tenants.filter((t) => t.isActive).length,
          newSignups30d,
          trialUsers,
          activeSubscribers: activePaid,
          expiredOrDowngraded,
          suspended,
          dailySignIns,
          monthlySignIns,
          failedLogins,
          openTickets,
          totalRevenue: Number(totalRevenue.toFixed(2)),
          totalBaseRevenue: Number(totalBaseRevenue.toFixed(2)),
          totalGstCollected: Number(totalGstCollected.toFixed(2)),
          capturedTransactions: capturedPayments.length,
        },
        systemHealth: {
          softwareVersion: env.SOFTWARE_VERSION,
          database: dbPing ? 'healthy' : 'degraded',
          smtpConfigured: Boolean(env.SMTP_HOST),
          smtpHost: env.SMTP_HOST || 'unconfigured',
          googleOAuthConfigured: env.GOOGLE_OAUTH_CONFIGURED,
          whatsappApiConfigured: isWhatsAppApiConfigured(),
          razorpayConfigured: isRazorpayConfigured(),
          nodeEnv: env.NODE_ENV,
        },
        planDistribution: plans.map((p) => ({
          code: p.code,
          name: p.name,
          count: planDist[p.code] || 0,
          priceInr: Number(p.priceInr),
        })),
        revenueTrend: Array.from(monthBuckets.entries()).map(([month, revenue]) => ({
          month,
          revenue: Number(revenue.toFixed(2)),
        })),
      },
    });
  })
);

// ---- Business / Tenant Management ----
saasAdminRouter.get(
  '/tenants',
  asyncHandler(async (_req, res) => {
    const tenants = await prisma.tenant.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        currentPlan: { select: { id: true, code: true, name: true } },
        _count: { select: { branches: true, users: true, payments: true } },
      },
    });

    const enriched = await Promise.all(
      tenants.map(async (t) => {
        const ent = await getTenantEntitlements(t.id);
        return {
          id: t.id,
          slug: t.slug,
          name: t.name,
          ownerEmail: t.ownerEmail,
          phone: t.phone,
          city: t.city,
          gstin: t.gstin,
          isActive: t.isActive,
          createdAt: t.createdAt,
          branchCount: t._count.branches,
          userCount: t._count.users,
          paymentCount: t._count.payments,
          entitlements: ent,
        };
      })
    );

    res.json({ success: true, data: enriched });
  })
);

saasAdminRouter.patch(
  '/tenants/:id/status',
  asyncHandler(async (req, res) => {
    const { isActive, reason } = z.object({
      isActive: z.boolean(),
      reason: z.string().max(200).default(''),
    }).parse(req.body);

    const tenant = await prisma.tenant.update({
      where: { id: req.params.id },
      data: {
        isActive,
        ...(!isActive ? { subscriptionStatus: 'SUSPENDED' } : {}),
      },
    });

    if (!isActive) {
      await prisma.session.updateMany({
        where: { user: { tenantId: tenant.id, role: { key: { not: 'SUPER_ADMIN' } } }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await recordAudit({
      req,
      tenantId: tenant.id,
      userId: req.auth!.userId,
      action: isActive ? 'TENANT_ENABLED' : 'TENANT_SUSPENDED',
      entityType: 'Tenant',
      entityId: tenant.id,
      after: { isActive, reason },
    });

    res.json({ success: true, data: tenant });
  })
);

saasAdminRouter.post(
  '/tenants/:id/override-plan',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      planCode: z.enum(['FREE', 'SILVER', 'GOLD']),
      mode: z.enum(['ACTIVATE_PAID', 'START_TRIAL', 'EXTEND_DAYS', 'DOWNGRADE_FREE']),
      days: z.coerce.number().int().min(1).max(3650).default(365),
      notes: z.string().max(300).default('Manual activation by Platform Super Admin'),
    }).parse(req.body);

    const tenant = await prisma.tenant.findUnique({ where: { id: req.params.id } });
    if (!tenant) throw new AppError(404, 'Business tenant not found.', 'NOT_FOUND');

    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: parsed.planCode } });
    if (!plan) throw new AppError(404, 'Plan not found.', 'NOT_FOUND');

    const now = new Date();
    let updated;
    if (parsed.mode === 'START_TRIAL') {
      const endsAt = new Date(now.getTime() + parsed.days * 86400 * 1000);
      updated = await prisma.$transaction(async (tx) => {
        const t = await tx.tenant.update({
          where: { id: tenant.id },
          data: {
            currentPlanId: plan.id,
            isTrialing: true,
            subscriptionStatus: 'TRIAL',
            trialStartsAt: now,
            trialEndsAt: endsAt,
          },
        });
        await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId: plan.id,
            status: 'TRIAL',
            isTrial: true,
            startsAt: now,
            endsAt,
            source: 'MANUAL_ADMIN',
            notes: parsed.notes,
            createdById: req.auth!.userId,
          },
        });
        return t;
      });
    } else if (parsed.mode === 'DOWNGRADE_FREE') {
      const freePlan = await prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } });
      updated = await prisma.$transaction(async (tx) => {
        const t = await tx.tenant.update({
          where: { id: tenant.id },
          data: {
            currentPlanId: freePlan?.id ?? plan.id,
            isTrialing: false,
            subscriptionStatus: 'DOWNGRADED_FREE',
          },
        });
        await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId: freePlan?.id ?? plan.id,
            status: 'DOWNGRADED_FREE',
            isTrial: false,
            startsAt: now,
            source: 'MANUAL_ADMIN',
            notes: parsed.notes,
            createdById: req.auth!.userId,
          },
        });
        return t;
      });
    } else {
      const startFrom =
        parsed.mode === 'EXTEND_DAYS' && tenant.currentPeriodEnd && tenant.currentPeriodEnd > now
          ? tenant.currentPeriodEnd
          : now;
      const endsAt = new Date(startFrom.getTime() + parsed.days * 86400 * 1000);
      updated = await prisma.$transaction(async (tx) => {
        const t = await tx.tenant.update({
          where: { id: tenant.id },
          data: {
            currentPlanId: plan.id,
            isTrialing: false,
            isActive: true,
            subscriptionStatus: 'ACTIVE',
            currentPeriodStart: startFrom,
            currentPeriodEnd: endsAt,
          },
        });
        await tx.subscription.create({
          data: {
            tenantId: tenant.id,
            planId: plan.id,
            status: 'ACTIVE',
            isTrial: false,
            startsAt: startFrom,
            endsAt,
            source: 'MANUAL_ADMIN',
            notes: parsed.notes,
            createdById: req.auth!.userId,
          },
        });
        return t;
      });
    }

    await recordAudit({
      req,
      tenantId: tenant.id,
      userId: req.auth!.userId,
      action: `TENANT_PLAN_${parsed.mode}`,
      entityType: 'Tenant',
      entityId: tenant.id,
      after: parsed,
    });

    res.json({ success: true, data: { tenant: updated, entitlements: await getTenantEntitlements(tenant.id) } });
  })
);

// ---- Plan Editor (Pricing, GST, Trial, Limits & Feature Flags) ----
saasAdminRouter.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const plans = await prisma.subscriptionPlan.findMany({ orderBy: { sortOrder: 'asc' } });
    res.json({
      success: true,
      data: plans.map((p) => ({
        ...p,
        priceInr: Number(p.priceInr),
        monthlyPriceInr: Number(p.monthlyPriceInr),
        gstRate: Number(p.gstRate),
      })),
    });
  })
);

saasAdminRouter.put(
  '/plans/:id',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(1).max(60).optional(),
      tagline: z.string().max(160).optional(),
      description: z.string().max(500).optional(),
      priceInr: z.coerce.number().min(0).max(1000000).optional(),
      monthlyPriceInr: z.coerce.number().min(0).max(1000000).optional(),
      gstRate: z.coerce.number().min(0).max(100).optional(),
      durationDays: z.coerce.number().int().min(0).max(3650).optional(),
      trialDays: z.coerce.number().int().min(0).max(365).optional(),
      isRecommended: z.boolean().optional(),
      isActive: z.boolean().optional(),
      limits: z.object({
        maxBranches: z.coerce.number().int().min(-1),
        maxUsers: z.coerce.number().int().min(-1),
        maxProducts: z.coerce.number().int().min(-1),
        maxInvoicesPerMonth: z.coerce.number().int().min(-1),
        maxStorageMb: z.coerce.number().int().min(-1).optional(),
        offlineAllowed: z.boolean().optional(),
      }).optional(),
      features: z.record(z.string(), z.boolean()).optional(),
    }).parse(req.body);

    const updated = await prisma.subscriptionPlan.update({
      where: { id: req.params.id },
      data: parsed,
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'SAAS_PLAN_UPDATED',
      entityType: 'SubscriptionPlan',
      entityId: updated.id,
      after: parsed,
    });

    res.json({
      success: true,
      data: { ...updated, priceInr: Number(updated.priceInr), monthlyPriceInr: Number(updated.monthlyPriceInr), gstRate: Number(updated.gstRate) },
    });
  })
);

// ---- Global Platform Settings ----
saasAdminRouter.get(
  '/platform-config',
  asyncHandler(async (_req, res) => {
    const cfg = await getPlatformConfig();
    res.json({ success: true, data: { ...cfg, defaultGstRate: Number(cfg.defaultGstRate) } });
  })
);

saasAdminRouter.put(
  '/platform-config',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      platformName: z.string().trim().min(1).max(120).optional(),
      supportEmail: z.string().trim().email().optional(),
      companyGstin: z.string().max(20).optional(),
      defaultTrialDays: z.coerce.number().int().min(1).max(365).optional(),
      defaultGstRate: z.coerce.number().min(0).max(100).optional(),
      trialGrantPlanCode: z.enum(['SILVER', 'GOLD']).optional(),
      autoStartTrialOnSignup: z.boolean().optional(),
      autoDowngradeEnabled: z.boolean().optional(),
      reminderDays: z.array(z.coerce.number().int().min(1).max(90)).optional(),
    }).parse(req.body);

    await getPlatformConfig();
    const updated = await prisma.platformConfig.update({
      where: { id: 'default' },
      data: parsed,
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'PLATFORM_CONFIG_UPDATED',
      entityType: 'PlatformConfig',
      entityId: 'default',
      after: parsed,
    });

    res.json({ success: true, data: { ...updated, defaultGstRate: Number(updated.defaultGstRate) } });
  })
);

// ---- Global SaaS Payment History & Audit Logs ----
saasAdminRouter.get(
  '/payments',
  asyncHandler(async (_req, res) => {
    const payments = await prisma.subscriptionPayment.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        tenant: { select: { name: true, ownerEmail: true } },
        plan: { select: { code: true, name: true } },
      },
    });
    res.json({
      success: true,
      data: payments.map((p) => ({
        ...p,
        baseAmount: Number(p.baseAmount),
        gstRate: Number(p.gstRate),
        gstAmount: Number(p.gstAmount),
        totalAmount: Number(p.totalAmount),
      })),
    });
  })
);

saasAdminRouter.get(
  '/audit-logs',
  asyncHandler(async (_req, res) => {
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        user: { select: { name: true, email: true } },
        tenant: { select: { name: true } },
      },
    });
    res.json({ success: true, data: logs });
  })
);

// ---- Live Gmail SMTP Test Email Endpoint (never exposes password!) ----
saasAdminRouter.post(
  '/test-email',
  asyncHandler(async (req, res) => {
    const { to } = z.object({ to: z.string().trim().email() }).parse(req.body);
    const result = await sendEmail({
      to,
      subject: 'BILZET SMTP Configuration Test',
      text: `Hello,\n\nThis is a live test email from your BILZET SaaS platform (v${env.SOFTWARE_VERSION}) confirming SMTP delivery is working.\n\nTime: ${new Date().toISOString()}`,
    });
    res.json({ success: true, data: result });
  })
);

// ---- Recent Sign-In & Failed Login Activity (Privacy-Aware) ----
saasAdminRouter.get(
  '/login-activity',
  asyncHandler(async (req, res) => {
    const limit = Math.min(100, Number(req.query.limit) || 50);
    const logs = await prisma.loginActivity.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, email: true, event: true, ipAddress: true, createdAt: true, user: { select: { name: true, role: { select: { key: true } } } } },
    });
    res.json({ success: true, data: logs });
  })
);

// ---- Support Tickets ----
saasAdminRouter.get(
  '/tickets',
  asyncHandler(async (_req, res) => {
    const tickets = await prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    res.json({ success: true, data: tickets });
  })
);

saasAdminRouter.patch(
  '/tickets/:id',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED']).optional(),
      adminNote: z.string().max(1000).optional(),
    }).parse(req.body);
    const updated = await prisma.supportTicket.update({ where: { id: req.params.id }, data: parsed });
    res.json({ success: true, data: updated });
  })
);

// ============================================================================
// PLATFORM CA / ACCOUNTING DASHBOARD (ZERO TENANT-PRIVATE INVOICES!)
// ============================================================================

saasAdminRouter.get(
  '/accounting/summary',
  asyncHandler(async (_req, res) => {
    const [payments, expenses, platformInvoices] = await Promise.all([
      prisma.subscriptionPayment.findMany({ where: { status: 'CAPTURED' }, orderBy: { createdAt: 'desc' }, include: { plan: { select: { code: true, name: true } }, tenant: { select: { name: true } } } }),
      prisma.platformExpense.findMany({ orderBy: { expenseDate: 'desc' } }),
      prisma.platformInvoice.findMany({ orderBy: { issuedAt: 'desc' }, take: 100 }),
    ]);

    const subBase = payments.reduce((s, p) => s.add(p.baseAmount), new Decimal(0));
    const subGst = payments.reduce((s, p) => s.add(p.gstAmount), new Decimal(0));
    const subTotal = payments.reduce((s, p) => s.add(p.totalAmount), new Decimal(0));
    const expTotal = expenses.reduce((s, e) => s.add(e.amount), new Decimal(0));
    const expGst = expenses.reduce((s, e) => s.add(e.gstAmount), new Decimal(0));

    res.json({
      success: true,
      data: {
        summary: {
          subscriptionRevenueBase: Number(subBase.toFixed(2)),
          subscriptionGstCollected: Number(subGst.toFixed(2)),
          subscriptionRevenueTotal: Number(subTotal.toFixed(2)),
          platformExpenses: Number(expTotal.toFixed(2)),
          expenseInputGst: Number(expGst.toFixed(2)),
          netGstPayable: Number(subGst.sub(expGst).toFixed(2)),
          netOperatingProfit: Number(subBase.sub(expTotal).toFixed(2)),
          capturedPaymentsCount: payments.length,
          expensesCount: expenses.length,
          platformInvoicesCount: platformInvoices.length,
        },
        expenses: expenses.map((e) => ({ ...e, amount: Number(e.amount), gstAmount: Number(e.gstAmount) })),
        invoices: platformInvoices.map((i) => ({ ...i, baseAmount: Number(i.baseAmount), gstRate: Number(i.gstRate), gstAmount: Number(i.gstAmount), totalAmount: Number(i.totalAmount) })),
        payments: payments.map((p) => ({
          id: p.id,
          receiptNumber: p.receiptNumber,
          tenantName: p.tenant.name,
          planName: p.plan.name,
          baseAmount: Number(p.baseAmount),
          gstAmount: Number(p.gstAmount),
          totalAmount: Number(p.totalAmount),
          paidAt: p.paidAt ?? p.createdAt,
        })),
      },
    });
  })
);

saasAdminRouter.post(
  '/accounting/expenses',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      category: z.string().trim().min(1).max(80),
      description: z.string().trim().min(1).max(250),
      amount: z.coerce.number().positive(),
      gstAmount: z.coerce.number().min(0).default(0),
      paymentMethod: z.string().default('BANK_TRANSFER'),
      vendor: z.string().max(120).default(''),
      expenseDate: z.string().optional(),
    }).parse(req.body);
    const created = await prisma.platformExpense.create({
      data: {
        ...parsed,
        expenseDate: parsed.expenseDate ? new Date(parsed.expenseDate) : new Date(),
        recordedById: req.auth!.userId,
      },
    });
    res.status(201).json({ success: true, data: { ...created, amount: Number(created.amount), gstAmount: Number(created.gstAmount) } });
  })
);

saasAdminRouter.delete(
  '/accounting/expenses/:id',
  asyncHandler(async (req, res) => {
    await prisma.platformExpense.delete({ where: { id: req.params.id } });
    res.json({ success: true, data: { deleted: true } });
  })
);

saasAdminRouter.get(
  '/accounting/export',
  asyncHandler(async (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase();
    const [payments, expenses] = await Promise.all([
      prisma.subscriptionPayment.findMany({ where: { status: 'CAPTURED' }, include: { plan: true, tenant: { select: { name: true } } }, orderBy: { createdAt: 'desc' } }),
      prisma.platformExpense.findMany({ orderBy: { expenseDate: 'desc' } }),
    ]);

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const wsRev = wb.addWorksheet('Platform Revenue');
      wsRev.columns = [
        { header: 'Receipt #', key: 'receiptNumber', width: 20 },
        { header: 'Business', key: 'tenant', width: 28 },
        { header: 'Plan', key: 'plan', width: 12 },
        { header: 'Base (INR)', key: 'base', width: 14 },
        { header: 'GST (INR)', key: 'gst', width: 14 },
        { header: 'Total (INR)', key: 'total', width: 14 },
        { header: 'Date', key: 'date', width: 14 },
      ];
      wsRev.addRows(payments.map((p) => ({ receiptNumber: p.receiptNumber, tenant: p.tenant.name, plan: p.plan.name, base: Number(p.baseAmount), gst: Number(p.gstAmount), total: Number(p.totalAmount), date: (p.paidAt ?? p.createdAt).toISOString().slice(0, 10) })));
      wsRev.getRow(1).font = { bold: true };

      const wsExp = wb.addWorksheet('Platform Expenses');
      wsExp.columns = [
        { header: 'Date', key: 'date', width: 14 },
        { header: 'Category', key: 'category', width: 20 },
        { header: 'Vendor', key: 'vendor', width: 20 },
        { header: 'Description', key: 'description', width: 32 },
        { header: 'Amount', key: 'amount', width: 14 },
        { header: 'GST', key: 'gst', width: 12 },
      ];
      wsExp.addRows(expenses.map((e) => ({ date: e.expenseDate.toISOString().slice(0, 10), category: e.category, vendor: e.vendor, description: e.description, amount: Number(e.amount), gst: Number(e.gstAmount) })));
      wsExp.getRow(1).font = { bold: true };

      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="bilzet-platform-accounting.xlsx"');
      res.send(Buffer.from(buf));
      return;
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ size: 'A4', margin: 36 });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="bilzet-platform-accounting.pdf"');
        res.send(Buffer.concat(chunks));
      });
      const totRev = payments.reduce((s, p) => s + Number(p.totalAmount), 0);
      const totGst = payments.reduce((s, p) => s + Number(p.gstAmount), 0);
      const totExp = expenses.reduce((s, e) => s + Number(e.amount), 0);
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#0B2D59').text('BILZET Platform CA / Accounting Report');
      doc.font('Helvetica').fontSize(9).fillColor('#334155').text(`Generated: ${new Date().toISOString().slice(0, 10)} (Platform subscription data only — zero tenant-private invoices)`);
      doc.moveDown(0.7);
      doc.text(`Subscription Revenue (incl. GST): Rs. ${totRev.toFixed(2)}  |  GST Collected: Rs. ${totGst.toFixed(2)}  |  Expenses: Rs. ${totExp.toFixed(2)}`);
      doc.moveDown(0.5);
      doc.font('Helvetica-Bold').fontSize(10).text('Subscription Payments');
      doc.font('Helvetica').fontSize(8);
      for (const p of payments.slice(0, 80)) {
        doc.text(`${p.receiptNumber} | ${p.tenant.name} | ${p.plan.name} | Rs. ${Number(p.totalAmount).toFixed(2)} | ${(p.paidAt ?? p.createdAt).toISOString().slice(0, 10)}`);
      }
      doc.end();
      return;
    }

    const csv = stringifyCsv(
      payments.map((p) => ({
        Receipt: sanitizeCsvCell(p.receiptNumber),
        Business: sanitizeCsvCell(p.tenant.name),
        Plan: p.plan.name,
        BaseINR: Number(p.baseAmount).toFixed(2),
        GSTINR: Number(p.gstAmount).toFixed(2),
        TotalINR: Number(p.totalAmount).toFixed(2),
        Date: (p.paidAt ?? p.createdAt).toISOString().slice(0, 10),
      })),
      { header: true, columns: ['Receipt', 'Business', 'Plan', 'BaseINR', 'GSTINR', 'TotalINR', 'Date'] }
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bilzet-platform-accounting.csv"');
    res.send(csv);
  })
);
