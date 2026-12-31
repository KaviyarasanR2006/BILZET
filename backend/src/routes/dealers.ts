import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import crypto from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireDealerAccess, requirePlatformSuperAdmin } from '../middleware/auth.js';
import { recordAudit } from '../lib/audit.js';

export const dealersRouter = Router();
dealersRouter.use(requireAuth);

// ---- Dealer Self-Service Portal (assigned businesses ONLY — ZERO tenant-private operational data!) ----
dealersRouter.get(
  '/my-portal',
  requireDealerAccess,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    const dealer = user?.dealerId
      ? await prisma.dealer.findUnique({ where: { id: user.dealerId } })
      : await prisma.dealer.findUnique({ where: { email: req.auth!.email } });
    if (!dealer) {
      res.json({ success: true, data: { dealer: null, businesses: [], commissions: [] } });
      return;
    }

    const [assignments, commissions] = await Promise.all([
      prisma.dealerAssignment.findMany({ where: { dealerId: dealer.id }, orderBy: { onboardedAt: 'desc' } }),
      prisma.dealerCommission.findMany({ where: { dealerId: dealer.id }, orderBy: { createdAt: 'desc' } }),
    ]);

    const tenantIds = assignments.map((a) => a.tenantId);
    const tenants = tenantIds.length
      ? await prisma.tenant.findMany({
          where: { id: { in: tenantIds } },
          select: {
            id: true,
            name: true,
            city: true,
            state: true,
            isActive: true,
            subscriptionStatus: true,
            isTrialing: true,
            trialEndsAt: true,
            createdAt: true,
            ownerEmail: dealer.canViewContact,
            phone: dealer.canViewContact,
            currentPlan: { select: { code: true, name: true } },
          },
        })
      : [];

    const tMap = new Map(tenants.map((t) => [t.id, t]));
    res.json({
      success: true,
      data: {
        dealer: {
          id: dealer.id,
          code: dealer.code,
          name: dealer.name,
          referralCode: dealer.referralCode,
          commissionPercent: Number(dealer.commissionPercent),
          region: dealer.region,
          canViewContact: dealer.canViewContact,
          canViewBilling: dealer.canViewBilling,
        },
        businesses: assignments.map((a) => ({
          assignmentId: a.id,
          status: a.status,
          onboardedAt: a.onboardedAt,
          tenant: tMap.get(a.tenantId) ?? null,
        })),
        commissions: commissions.map((c) => ({
          ...c,
          baseAmount: Number(c.baseAmount),
          commissionPct: Number(c.commissionPct),
          amount: Number(c.amount),
        })),
        totals: {
          assignedCount: assignments.length,
          totalCommission: Number(commissions.reduce((s, c) => s.add(c.amount), new Decimal(0)).toFixed(2)),
          pendingCommission: Number(
            commissions.filter((c) => c.status === 'PENDING').reduce((s, c) => s.add(c.amount), new Decimal(0)).toFixed(2)
          ),
        },
      },
    });
  })
);

// ---- Super Admin Dealer Management ----
dealersRouter.use(requirePlatformSuperAdmin);

dealersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const dealers = await prisma.dealer.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { assignments: true, commissions: true } },
        commissions: { select: { amount: true, status: true } },
      },
    });
    res.json({
      success: true,
      data: dealers.map((d) => ({
        ...d,
        commissionPercent: Number(d.commissionPercent),
        assignedCount: d._count.assignments,
        totalCommission: Number(d.commissions.reduce((s, c) => s.add(c.amount), new Decimal(0)).toFixed(2)),
        pendingCommission: Number(
          d.commissions.filter((c) => c.status === 'PENDING').reduce((s, c) => s.add(c.amount), new Decimal(0)).toFixed(2)
        ),
        commissions: undefined,
      })),
    });
  })
);

dealersRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().trim().email(),
      phone: z.string().max(25).default(''),
      region: z.string().max(80).default(''),
      commissionPercent: z.coerce.number().min(0).max(80).default(10),
      canViewContact: z.boolean().default(true),
      canViewBilling: z.boolean().default(false),
    }).parse(req.body);

    const code = `DLR-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const referralCode = `BZ-${parsed.name.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase()}${crypto.randomInt(100, 999)}`;
    const dealerRole = await prisma.role.findUnique({ where: { key: 'DEALER' } });

    const dealer = await prisma.$transaction(async (tx) => {
      const created = await tx.dealer.create({
        data: { ...parsed, email: parsed.email.toLowerCase(), code, referralCode },
      });
      if (dealerRole) {
        await tx.user.upsert({
          where: { email: parsed.email.toLowerCase() },
          update: { dealerId: created.id, roleId: dealerRole.id },
          create: {
            email: parsed.email.toLowerCase(),
            name: parsed.name,
            phone: parsed.phone || null,
            roleId: dealerRole.id,
            dealerId: created.id,
            isActive: true,
          },
        });
      }
      return created;
    });

    await recordAudit({ req, userId: req.auth!.userId, action: 'DEALER_CREATED', entityType: 'Dealer', entityId: dealer.id, after: parsed });
    res.status(201).json({ success: true, data: dealer });
  })
);

dealersRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().max(25).optional(),
      region: z.string().max(80).optional(),
      commissionPercent: z.coerce.number().min(0).max(80).optional(),
      isActive: z.boolean().optional(),
      canViewContact: z.boolean().optional(),
      canViewBilling: z.boolean().optional(),
    }).parse(req.body);
    const updated = await prisma.dealer.update({ where: { id: req.params.id }, data: parsed });
    res.json({ success: true, data: updated });
  })
);

dealersRouter.post(
  '/:id/assign',
  asyncHandler(async (req, res) => {
    const { tenantId, notes } = z.object({ tenantId: z.string().min(1), notes: z.string().max(300).default('') }).parse(req.body);
    const assignment = await prisma.dealerAssignment.upsert({
      where: { tenantId },
      update: { dealerId: req.params.id, status: 'ACTIVE', notes },
      create: { dealerId: req.params.id, tenantId, notes },
    });
    res.status(201).json({ success: true, data: assignment });
  })
);

dealersRouter.post(
  '/:id/commissions',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      tenantId: z.string().min(1),
      baseAmount: z.coerce.number().positive(),
      status: z.enum(['PENDING', 'PAID']).default('PENDING'),
    }).parse(req.body);
    const dealer = await prisma.dealer.findUnique({ where: { id: req.params.id } });
    if (!dealer) throw new AppError(404, 'Dealer not found.', 'NOT_FOUND');
    const amount = new Decimal(parsed.baseAmount).mul(dealer.commissionPercent).div(100).toDecimalPlaces(2);
    const rec = await prisma.dealerCommission.create({
      data: {
        dealerId: dealer.id,
        tenantId: parsed.tenantId,
        baseAmount: parsed.baseAmount,
        commissionPct: dealer.commissionPercent,
        amount: amount.toFixed(2),
        status: parsed.status,
        paidAt: parsed.status === 'PAID' ? new Date() : null,
      },
    });
    res.status(201).json({ success: true, data: rec });
  })
);

dealersRouter.get(
  '/:id/details',
  asyncHandler(async (req, res) => {
    const [assignments, commissions] = await Promise.all([
      prisma.dealerAssignment.findMany({ where: { dealerId: req.params.id }, orderBy: { onboardedAt: 'desc' } }),
      prisma.dealerCommission.findMany({ where: { dealerId: req.params.id }, orderBy: { createdAt: 'desc' } }),
    ]);
    const tIds = assignments.map((a) => a.tenantId);
    const tenants = tIds.length
      ? await prisma.tenant.findMany({
          where: { id: { in: tIds } },
          select: { id: true, name: true, city: true, subscriptionStatus: true, isActive: true, currentPlan: { select: { name: true } } },
        })
      : [];
    const map = new Map(tenants.map((t) => [t.id, t]));
    res.json({
      success: true,
      data: {
        assignments: assignments.map((a) => ({ ...a, tenant: map.get(a.tenantId) ?? null })),
        commissions: commissions.map((c) => ({ ...c, baseAmount: Number(c.baseAmount), commissionPct: Number(c.commissionPct), amount: Number(c.amount) })),
      },
    });
  })
);
