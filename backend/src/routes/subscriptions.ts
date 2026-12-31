import { Router } from 'express';
import express from 'express';
import { Decimal } from 'decimal.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { getPlatformConfig, getTenantEntitlements } from '../lib/entitlements.js';
import {
  createRazorpayOrder,
  generateSubscriptionReceiptPdf,
  isRazorpayConfigured,
  verifyRazorpayPaymentSignature,
  verifyRazorpayWebhookSignature,
} from '../lib/razorpay.js';
import { ALL_FEATURE_KEYS, FEATURE_LABELS } from '../config/plans.js';
import { recordAudit } from '../lib/audit.js';
import { sendEmail } from '../lib/email.js';

export const subscriptionsRouter = Router();

function nextReceiptNumber(): string {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `SAAS-${y}${m}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function activatePaidSubscription(params: {
  paymentId: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  method?: string;
  rawPayload?: unknown;
}) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.subscriptionPayment.findUnique({
      where: { id: params.paymentId },
      include: { plan: true, tenant: true },
    });
    if (!payment) throw new AppError(404, 'Payment record not found.', 'NOT_FOUND');

    // Idempotent check — never double-extend subscription
    if (payment.status === 'CAPTURED' && payment.subscriptionId) {
      return { payment, alreadyActivated: true };
    }

    const now = new Date();
    const baseStart =
      payment.tenant.subscriptionStatus === 'ACTIVE' &&
      payment.tenant.currentPlanId === payment.planId &&
      payment.tenant.currentPeriodEnd &&
      payment.tenant.currentPeriodEnd > now
        ? payment.tenant.currentPeriodEnd
        : now;

    const durationDays = payment.plan.durationDays > 0 ? payment.plan.durationDays : 365;
    const periodEnd = new Date(baseStart.getTime() + durationDays * 86400 * 1000);

    const sub = await tx.subscription.create({
      data: {
        tenantId: payment.tenantId,
        planId: payment.planId,
        status: 'ACTIVE',
        isTrial: false,
        startsAt: baseStart,
        endsAt: periodEnd,
        baseAmount: payment.baseAmount,
        gstAmount: payment.gstAmount,
        totalAmount: payment.totalAmount,
        source: 'RAZORPAY',
        notes: `Razorpay payment ${params.razorpayPaymentId ?? payment.razorpayPaymentId ?? ''}`.trim(),
      },
    });

    await tx.tenant.update({
      where: { id: payment.tenantId },
      data: {
        currentPlanId: payment.planId,
        isTrialing: false,
        subscriptionStatus: 'ACTIVE',
        currentPeriodStart: baseStart,
        currentPeriodEnd: periodEnd,
      },
    });

    const updatedPayment = await tx.subscriptionPayment.update({
      where: { id: payment.id },
      data: {
        subscriptionId: sub.id,
        status: 'CAPTURED',
        razorpayPaymentId: params.razorpayPaymentId ?? payment.razorpayPaymentId,
        razorpaySignature: params.razorpaySignature ?? payment.razorpaySignature,
        method: params.method ?? payment.method,
        rawPayload: (params.rawPayload as any) ?? undefined,
        verifiedAt: now,
        paidAt: now,
      },
    });

    await tx.subscriptionNotification.create({
      data: {
        tenantId: payment.tenantId,
        type: 'PLAN_ACTIVATED',
        channel: 'IN_APP',
        title: `${payment.plan.name} plan activated!`,
        message: `Thank you for upgrading "${payment.tenant.name}" to ${payment.plan.name}. Valid through ${periodEnd.toLocaleDateString('en-IN')}. Receipt: ${payment.receiptNumber}.`,
      },
    });

    // Platform CA/Accounting invoice record (strictly platform subscription billing — never tenant-private bills)
    await tx.platformInvoice.create({
      data: {
        invoiceNumber: `PINV-${payment.receiptNumber}`,
        tenantId: payment.tenantId,
        tenantName: payment.tenant.name,
        planCode: payment.plan.code,
        baseAmount: payment.baseAmount,
        gstRate: payment.gstRate,
        gstAmount: payment.gstAmount,
        totalAmount: payment.totalAmount,
        status: 'PAID',
        paymentId: payment.id,
      },
    });

    // Automatically record dealer commission if tenant was onboarded by a dealer
    const dealerAssign = await tx.dealerAssignment.findUnique({ where: { tenantId: payment.tenantId }, include: { dealer: true } });
    if (dealerAssign?.dealer?.isActive) {
      const commAmt = new Decimal(payment.baseAmount).mul(dealerAssign.dealer.commissionPercent).div(100).toDecimalPlaces(2);
      await tx.dealerCommission.create({
        data: {
          dealerId: dealerAssign.dealerId,
          tenantId: payment.tenantId,
          paymentId: payment.id,
          baseAmount: payment.baseAmount,
          commissionPct: dealerAssign.dealer.commissionPercent,
          amount: commAmt.toFixed(2),
          status: 'PENDING',
        },
      });
    }

    return { payment: updatedPayment, subscription: sub, alreadyActivated: false };
  });
}

// ---- Public Plans Catalog ----
subscriptionsRouter.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const [plans, platformConfig] = await Promise.all([
      prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { sortOrder: 'asc' },
      }),
      getPlatformConfig(),
    ]);

    res.json({
      success: true,
      data: {
        plans: plans.map((p) => {
          const base = new Decimal(p.priceInr);
          const gstRate = new Decimal(p.gstRate);
          const gstAmount = base.mul(gstRate).div(100).toDecimalPlaces(2);
          const totalAmount = base.add(gstAmount).toDecimalPlaces(2);
          return {
            id: p.id,
            code: p.code,
            name: p.name,
            tagline: p.tagline,
            description: p.description,
            priceInr: Number(base),
            gstRate: Number(gstRate),
            gstAmount: Number(gstAmount),
            totalPayable: Number(totalAmount),
            billingCycle: p.billingCycle,
            durationDays: p.durationDays,
            trialDays: p.trialDays,
            isRecommended: p.isRecommended,
            limits: p.limits,
            features: p.features,
          };
        }),
        featureCatalog: ALL_FEATURE_KEYS.map((key) => ({ key, ...FEATURE_LABELS[key] })),
        platform: {
          platformName: platformConfig.platformName,
          defaultTrialDays: platformConfig.defaultTrialDays,
          trialGrantPlanCode: platformConfig.trialGrantPlanCode,
        },
        razorpay: {
          configured: isRazorpayConfigured(),
          keyId: env.RAZORPAY_KEY_ID || null,
        },
      },
    });
  })
);

// ---- Razorpay Webhook (Raw Body HMAC Verification — No Auth Cookie) ----
subscriptionsRouter.post(
  '/webhook',
  express.raw({ type: 'application/json' }),
  asyncHandler(async (req, res) => {
    const sig = req.get('x-razorpay-signature') || '';
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));

    if (!verifyRazorpayWebhookSignature(rawBody, sig)) {
      throw new AppError(401, 'Invalid Razorpay webhook signature.', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const event = JSON.parse(rawBody.toString('utf8'));
    const eventType: string = event?.event || '';
    const entity = event?.payload?.payment?.entity || event?.payload?.order?.entity;
    const orderId: string | undefined = entity?.order_id || entity?.id;

    if (orderId) {
      const payment = await prisma.subscriptionPayment.findUnique({ where: { razorpayOrderId: orderId } });
      if (payment) {
        if (eventType === 'payment.captured' || eventType === 'order.paid') {
          await activatePaidSubscription({
            paymentId: payment.id,
            razorpayPaymentId: entity?.id,
            method: (entity?.method || 'RAZORPAY').toUpperCase(),
            rawPayload: event,
          });
        } else if (eventType === 'payment.failed') {
          await prisma.subscriptionPayment.update({
            where: { id: payment.id },
            data: {
              status: 'FAILED',
              failureReason: entity?.error_description || 'Payment failed at gateway.',
              rawPayload: event,
            },
          });
        }
      }
    }

    res.json({ success: true, received: true });
  })
);

// ---- Authenticated Tenant Subscription Routes ----
subscriptionsRouter.use(requireAuth);

subscriptionsRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    if (!req.auth!.tenantId) {
      res.json({
        success: true,
        data: {
          isPlatformAdmin: true,
          entitlements: null,
          subscriptions: [],
          payments: [],
        },
      });
      return;
    }

    const entitlements = await getTenantEntitlements(req.auth!.tenantId);
    const [subscriptions, payments] = await Promise.all([
      prisma.subscription.findMany({
        where: { tenantId: req.auth!.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: { plan: { select: { code: true, name: true } } },
      }),
      prisma.subscriptionPayment.findMany({
        where: { tenantId: req.auth!.tenantId },
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: { plan: { select: { code: true, name: true } } },
      }),
    ]);

    res.json({
      success: true,
      data: {
        isPlatformAdmin: false,
        entitlements,
        subscriptions: subscriptions.map((s) => ({
          ...s,
          baseAmount: Number(s.baseAmount),
          gstAmount: Number(s.gstAmount),
          totalAmount: Number(s.totalAmount),
        })),
        payments: payments.map((p) => ({
          ...p,
          baseAmount: Number(p.baseAmount),
          gstRate: Number(p.gstRate),
          gstAmount: Number(p.gstAmount),
          totalAmount: Number(p.totalAmount),
        })),
      },
    });
  })
);

// ---- Support Ticket Submission (Tenant -> Super Admin Support Desk) ----
subscriptionsRouter.post(
  '/support-ticket',
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      subject: z.string().trim().min(3).max(160),
      message: z.string().trim().min(5).max(2000),
      priority: z.enum(['LOW', 'NORMAL', 'HIGH']).default('NORMAL'),
    }).parse(req.body);
    const tenant = req.auth!.tenantId ? await prisma.tenant.findUnique({ where: { id: req.auth!.tenantId }, select: { name: true } }) : null;
    const ticket = await prisma.supportTicket.create({
      data: {
        tenantId: req.auth!.tenantId,
        tenantName: tenant?.name || '',
        userEmail: req.auth!.email,
        ...parsed,
      },
    });
    res.status(201).json({ success: true, data: ticket });
  })
);

subscriptionsRouter.post(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    await prisma.subscriptionNotification.updateMany({
      where: { id: req.params.id, tenantId: req.auth!.tenantId ?? '' },
      data: { readAt: new Date() },
    });
    res.json({ success: true, data: { read: true } });
  })
);

// ---- Optional One-Time 30-Day Gold Premium Trial Activation ----
subscriptionsRouter.post(
  '/activate-trial',
  requirePermission('subscription.manage'),
  asyncHandler(async (req, res) => {
    const tenantId = req.auth!.tenantId;
    if (!tenantId) {
      throw new AppError(400, 'Platform admin accounts do not activate tenant trials.', 'PLATFORM_ADMIN');
    }

    const [tenant, platform, freePlan] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId }, include: { currentPlan: true } }),
      getPlatformConfig(),
      prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } }),
    ]);
    if (!tenant) throw new AppError(404, 'Business account not found.', 'NOT_FOUND');

    if (tenant.trialUsed || tenant.trialStartsAt) {
      throw new AppError(409, 'Your one-time 30-day free Gold trial has already been used for this account.', 'TRIAL_ALREADY_USED');
    }
    if (tenant.isTrialing) {
      throw new AppError(409, 'A free trial is already active for this account.', 'TRIAL_ACTIVE');
    }
    if (tenant.subscriptionStatus === 'ACTIVE' && tenant.currentPlan && tenant.currentPlan.code !== 'FREE' && (!tenant.currentPeriodEnd || tenant.currentPeriodEnd > new Date())) {
      throw new AppError(400, 'You already have an active paid subscription plan.', 'PAID_PLAN_ACTIVE');
    }

    const now = new Date();
    const trialDays = freePlan?.trialDays && freePlan.trialDays > 0 ? freePlan.trialDays : platform.defaultTrialDays || 30;
    const trialEndsAt = new Date(now.getTime() + trialDays * 86400 * 1000);
    const grantPlan = await prisma.subscriptionPlan.findUnique({ where: { code: platform.trialGrantPlanCode || 'GOLD' } });

    await prisma.$transaction(async (tx) => {
      await tx.tenant.update({
        where: { id: tenant.id },
        data: {
          currentPlanId: freePlan?.id ?? tenant.currentPlanId,
          isTrialing: true,
          trialUsed: true,
          subscriptionStatus: 'TRIAL',
          trialStartsAt: now,
          trialEndsAt,
        },
      });
      await tx.subscription.create({
        data: {
          tenantId: tenant.id,
          planId: grantPlan?.id ?? freePlan?.id ?? tenant.currentPlanId!,
          status: 'TRIAL',
          isTrial: true,
          startsAt: now,
          endsAt: trialEndsAt,
          source: 'USER_TRIAL_ACTIVATION',
          notes: `User activated optional ${trialDays}-day Gold Premium trial.`,
          createdById: req.auth!.userId,
        },
      });
      await tx.subscriptionNotification.create({
        data: {
          tenantId: tenant.id,
          type: 'TRIAL_STARTED',
          channel: 'IN_APP',
          title: `Your ${trialDays}-day Gold Premium trial is now active!`,
          message: `All Gold features are unlocked until ${trialEndsAt.toLocaleDateString('en-IN')}. Your business data is always preserved when the trial ends.`,
        },
      });
    });

    await recordAudit({
      req,
      tenantId: tenant.id,
      userId: req.auth!.userId,
      action: 'TRIAL_ACTIVATED',
      entityType: 'Tenant',
      entityId: tenant.id,
      after: { trialDays, trialEndsAt: trialEndsAt.toISOString() },
    });

    res.json({
      success: true,
      data: {
        activated: true,
        trialDays,
        trialEndsAt: trialEndsAt.toISOString(),
        entitlements: await getTenantEntitlements(tenant.id),
      },
    });
  })
);

subscriptionsRouter.post(
  '/create-order',
  requirePermission('subscription.manage'),
  asyncHandler(async (req, res) => {
    const { planCode } = z.object({ planCode: z.enum(['SILVER', 'GOLD']) }).parse(req.body);
    const tenantId = req.auth!.tenantId;
    if (!tenantId) {
      throw new AppError(400, 'Platform admin accounts do not purchase tenant subscriptions.', 'PLATFORM_ADMIN');
    }

    const plan = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
    if (!plan || !plan.isActive) throw new AppError(404, 'Selected plan is unavailable.', 'NOT_FOUND');

    const base = new Decimal(plan.priceInr);
    const gstRate = new Decimal(plan.gstRate);
    const gstAmount = base.mul(gstRate).div(100).toDecimalPlaces(2);
    const totalAmount = base.add(gstAmount).toDecimalPlaces(2);
    const amountPaise = Math.round(Number(totalAmount.mul(100)));

    if (amountPaise <= 0) {
      throw new AppError(400, 'Paid plan price must be greater than zero.', 'INVALID_AMOUNT');
    }

    const receiptNumber = nextReceiptNumber();
    const order = await createRazorpayOrder({
      amountPaise,
      currency: 'INR',
      receipt: receiptNumber,
      notes: {
        tenantId,
        planCode: plan.code,
        userId: req.auth!.userId,
      },
    });

    const payment = await prisma.subscriptionPayment.create({
      data: {
        receiptNumber,
        tenantId,
        planId: plan.id,
        razorpayOrderId: order.id,
        baseAmount: base.toFixed(2),
        gstRate: gstRate.toFixed(2),
        gstAmount: gstAmount.toFixed(2),
        totalAmount: totalAmount.toFixed(2),
        currency: 'INR',
        status: 'CREATED',
        method: 'RAZORPAY',
      },
    });

    await recordAudit({
      req,
      tenantId,
      userId: req.auth!.userId,
      action: 'SUBSCRIPTION_ORDER_CREATED',
      entityType: 'SubscriptionPayment',
      entityId: payment.id,
      after: { planCode: plan.code, orderId: order.id, totalAmount: totalAmount.toFixed(2) },
    });

    res.status(201).json({
      success: true,
      data: {
        paymentId: payment.id,
        receiptNumber,
        razorpayKeyId: env.RAZORPAY_KEY_ID,
        orderId: order.id,
        amountPaise,
        currency: 'INR',
        plan: { code: plan.code, name: plan.name, baseAmount: Number(base), gstAmount: Number(gstAmount), totalAmount: Number(totalAmount) },
      },
    });
  })
);

subscriptionsRouter.post(
  '/verify-payment',
  requirePermission('subscription.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      razorpay_order_id: z.string().min(1),
      razorpay_payment_id: z.string().min(1),
      razorpay_signature: z.string().min(1),
    }).parse(req.body);

    const payment = await prisma.subscriptionPayment.findUnique({
      where: { razorpayOrderId: parsed.razorpay_order_id },
      include: { plan: true, tenant: true },
    });
    if (!payment || payment.tenantId !== req.auth!.tenantId) {
      throw new AppError(404, 'Matching subscription order not found.', 'NOT_FOUND');
    }

    const valid = verifyRazorpayPaymentSignature({
      orderId: parsed.razorpay_order_id,
      paymentId: parsed.razorpay_payment_id,
      signature: parsed.razorpay_signature,
    });
    if (!valid) {
      await prisma.subscriptionPayment.update({
        where: { id: payment.id },
        data: { status: 'FAILED', failureReason: 'Signature verification failed.' },
      });
      throw new AppError(400, 'Payment signature verification failed. Please contact support.', 'INVALID_SIGNATURE');
    }

    const result = await activatePaidSubscription({
      paymentId: payment.id,
      razorpayPaymentId: parsed.razorpay_payment_id,
      razorpaySignature: parsed.razorpay_signature,
      rawPayload: parsed,
    });

    sendEmail({
      to: payment.tenant.ownerEmail,
      subject: `Subscription Activated: ${payment.plan.name} (${payment.receiptNumber})`,
      text: `Thank you! Your ${payment.plan.name} subscription for ${payment.tenant.name} is now active. Total paid: Rs. ${Number(payment.totalAmount).toFixed(2)}.`,
    }).catch(() => {});

    await recordAudit({
      req,
      tenantId: payment.tenantId,
      userId: req.auth!.userId,
      action: 'SUBSCRIPTION_PAYMENT_VERIFIED',
      entityType: 'SubscriptionPayment',
      entityId: payment.id,
      after: { planCode: payment.plan.code, razorpayPaymentId: parsed.razorpay_payment_id },
    });

    res.json({
      success: true,
      data: {
        verified: true,
        alreadyActivated: result.alreadyActivated,
        receiptNumber: payment.receiptNumber,
        entitlements: await getTenantEntitlements(payment.tenantId),
      },
    });
  })
);

subscriptionsRouter.post(
  '/mark-failed',
  requirePermission('subscription.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      orderId: z.string().min(1),
      reason: z.string().max(300).default('Checkout cancelled or payment failed.'),
    }).parse(req.body);
    await prisma.subscriptionPayment.updateMany({
      where: { razorpayOrderId: parsed.orderId, tenantId: req.auth!.tenantId ?? '', status: 'CREATED' },
      data: { status: 'FAILED', failureReason: parsed.reason },
    });
    res.json({ success: true, data: { updated: true } });
  })
);

subscriptionsRouter.get(
  '/payments/:id/receipt',
  asyncHandler(async (req, res) => {
    const payment = await prisma.subscriptionPayment.findUnique({
      where: { id: req.params.id },
      include: { tenant: true, plan: true, subscription: true },
    });
    if (!payment) throw new AppError(404, 'Receipt not found.', 'NOT_FOUND');
    const isPlatformAdmin = req.auth!.roleKey === 'SUPER_ADMIN' && !req.auth!.tenantId;
    if (!isPlatformAdmin && payment.tenantId !== req.auth!.tenantId) {
      throw new AppError(403, 'Access denied.', 'FORBIDDEN');
    }

    const platform = await getPlatformConfig();
    const pdf = await generateSubscriptionReceiptPdf({
      platformName: platform.platformName,
      companyGstin: platform.companyGstin,
      receiptNumber: payment.receiptNumber,
      paidAt: payment.paidAt ?? payment.createdAt,
      tenantName: payment.tenant.name,
      tenantEmail: payment.tenant.ownerEmail,
      tenantGstin: payment.tenant.gstin,
      planName: payment.plan.name,
      baseAmount: Number(payment.baseAmount),
      gstRate: Number(payment.gstRate),
      gstAmount: Number(payment.gstAmount),
      totalAmount: Number(payment.totalAmount),
      razorpayPaymentId: payment.razorpayPaymentId,
      periodStart: payment.subscription?.startsAt,
      periodEnd: payment.subscription?.endsAt,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${payment.receiptNumber}.pdf"`);
    res.send(pdf);
  })
);
