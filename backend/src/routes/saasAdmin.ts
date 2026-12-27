import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requirePlatformSuperAdmin } from '../middleware/auth.js';
import { getPlatformConfig, getTenantEntitlements } from '../lib/entitlements.js';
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

    res.json({
      success: true,
      data: {
        kpis: {
          totalBusinesses: tenants.length,
          trialUsers,
          activeSubscribers: activePaid,
          expiredOrDowngraded,
          suspended,
          totalRevenue: Number(totalRevenue.toFixed(2)),
          totalBaseRevenue: Number(totalBaseRevenue.toFixed(2)),
          totalGstCollected: Number(totalGstCollected.toFixed(2)),
          capturedTransactions: capturedPayments.length,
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
      data: { ...updated, priceInr: Number(updated.priceInr), gstRate: Number(updated.gstRate) },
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
