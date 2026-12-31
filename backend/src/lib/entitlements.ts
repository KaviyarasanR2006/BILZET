import { prisma } from './prisma.js';
import { sendEmail } from './email.js';
import { ALL_FEATURE_KEYS, DEFAULT_SUBSCRIPTION_PLANS, type FeatureKey, type PlanLimits } from '../config/plans.js';

export interface TenantEntitlements {
  tenantId: string;
  tenantName: string;
  isActive: boolean;
  currentPlanCode: string;
  currentPlanName: string;
  effectivePlanCode: string;
  effectivePlanName: string;
  subscriptionStatus: string;
  isTrialing: boolean;
  trialUsed: boolean;
  trialDaysTotal: number;
  trialDaysRemaining: number;
  trialStartsAt: string | null;
  trialEndsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  features: Record<FeatureKey, boolean>;
  limits: PlanLimits;
  usage: {
    branches: number;
    users: number;
    products: number;
    invoicesThisMonth: number;
  };
  unreadNotifications: Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    sentAt: string;
  }>;
}

export async function getPlatformConfig() {
  const existing = await prisma.platformConfig.findUnique({ where: { id: 'default' } });
  if (existing) return existing;
  return prisma.platformConfig.create({
    data: { id: 'default' },
  });
}

function normalizeFeatures(raw: unknown): Record<FeatureKey, boolean> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, boolean>;
  const out = {} as Record<FeatureKey, boolean>;
  for (const k of ALL_FEATURE_KEYS) out[k] = Boolean(src[k]);
  return out;
}

function normalizeLimits(raw: unknown): PlanLimits {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, number>;
  return {
    maxBranches: typeof src.maxBranches === 'number' ? src.maxBranches : 1,
    maxUsers: typeof src.maxUsers === 'number' ? src.maxUsers : 2,
    maxProducts: typeof src.maxProducts === 'number' ? src.maxProducts : 100,
    maxInvoicesPerMonth: typeof src.maxInvoicesPerMonth === 'number' ? src.maxInvoicesPerMonth : 150,
  };
}

async function emitNotificationOnce(tenantId: string, ownerEmail: string, type: string, title: string, message: string) {
  const existing = await prisma.subscriptionNotification.findFirst({
    where: { tenantId, type },
  });
  if (existing) return;

  await prisma.subscriptionNotification.create({
    data: { tenantId, type, channel: 'IN_APP', title, message },
  });
  // Best-effort SMTP email notification (non-blocking)
  sendEmail({ to: ownerEmail, subject: title, text: message }).catch(() => {});
}

/**
 * Evaluates trial expiry & paid period expiry atomically without deleting any business data.
 * Also emits deduplicated trial reminders (7d / 3d / 1d / expired).
 */
export async function getTenantEntitlements(tenantId: string): Promise<TenantEntitlements> {
  const platformCfg = await getPlatformConfig();
  let tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    include: { currentPlan: true },
  });
  if (!tenant) {
    throw new Error(`Tenant ${tenantId} not found`);
  }

  const now = new Date();
  const plans = await prisma.subscriptionPlan.findMany();
  const planByCode = new Map(plans.map((p) => [p.code, p]));
  const freePlan = planByCode.get('FREE');

  // Auto-downgrade expired trial (zero data deleted!)
  if (platformCfg.autoDowngradeEnabled && tenant.isTrialing && tenant.trialEndsAt && tenant.trialEndsAt <= now) {
    if (freePlan) {
      tenant = await prisma.$transaction(async (tx) => {
        const updated = await tx.tenant.update({
          where: { id: tenant!.id },
          data: {
            isTrialing: false,
            subscriptionStatus: 'DOWNGRADED_FREE',
            currentPlanId: freePlan.id,
          },
          include: { currentPlan: true },
        });
        await tx.subscription.create({
          data: {
            tenantId: tenant!.id,
            planId: freePlan.id,
            status: 'DOWNGRADED_FREE',
            isTrial: false,
            startsAt: now,
            source: 'AUTO_DOWNGRADE',
            notes: '30-day Gold trial ended. Account automatically downgraded to Free plan with all data preserved.',
          },
        });
        return updated;
      });
      await emitNotificationOnce(
        tenant.id,
        tenant.ownerEmail,
        'TRIAL_EXPIRED',
        'Your 30-day free trial has ended',
        `Your business "${tenant.name}" has been downgraded to the Free plan. All your invoices, products, and customer records remain completely safe. Upgrade to Silver (₹1,500/yr) or Gold (₹2,999/yr) anytime to restore premium features.`
      );
    }
  }

  // Auto-downgrade expired paid period
  if (
    platformCfg.autoDowngradeEnabled &&
    !tenant.isTrialing &&
    tenant.subscriptionStatus === 'ACTIVE' &&
    tenant.currentPeriodEnd &&
    tenant.currentPeriodEnd <= now
  ) {
    if (freePlan) {
      tenant = await prisma.$transaction(async (tx) => {
        const updated = await tx.tenant.update({
          where: { id: tenant!.id },
          data: {
            subscriptionStatus: 'EXPIRED',
            currentPlanId: freePlan.id,
          },
          include: { currentPlan: true },
        });
        await tx.subscription.create({
          data: {
            tenantId: tenant!.id,
            planId: freePlan.id,
            status: 'EXPIRED',
            isTrial: false,
            startsAt: now,
            source: 'AUTO_DOWNGRADE',
            notes: 'Paid subscription expired. Switched to Free plan with data preserved.',
          },
        });
        return updated;
      });
      await emitNotificationOnce(
        tenant.id,
        tenant.ownerEmail,
        'PLAN_EXPIRED',
        'Your subscription has expired',
        `Your paid plan for "${tenant.name}" has ended. Renew Silver or Gold anytime to continue using premium features.`
      );
    }
  }

  // Compute remaining trial days & emit reminders (7d / 3d / 1d)
  let trialDaysRemaining = 0;
  let trialDaysTotal = platformCfg.defaultTrialDays;
  if (tenant.isTrialing && tenant.trialEndsAt) {
    const msLeft = Math.max(0, tenant.trialEndsAt.getTime() - now.getTime());
    trialDaysRemaining = Math.ceil(msLeft / (86400 * 1000));
    if (tenant.trialStartsAt) {
      trialDaysTotal = Math.max(1, Math.round((tenant.trialEndsAt.getTime() - tenant.trialStartsAt.getTime()) / (86400 * 1000)));
    }
    const reminderDays = Array.isArray(platformCfg.reminderDays) ? (platformCfg.reminderDays as number[]) : [7, 3, 1];
    for (const d of reminderDays) {
      if (trialDaysRemaining <= d && trialDaysRemaining > 0) {
        await emitNotificationOnce(
          tenant.id,
          tenant.ownerEmail,
          `TRIAL_${d}D`,
          `${trialDaysRemaining} day${trialDaysRemaining === 1 ? '' : 's'} left in your free trial`,
          `Your 30-day Gold Premium trial for "${tenant.name}" expires on ${tenant.trialEndsAt.toLocaleDateString('en-IN')}. Upgrade to Silver (₹1,500/yr) or Gold (₹2,999/yr) to keep all premium features active.`
        );
      }
    }
  }

  // Determine effective plan (full Gold access during active Free trial!)
  const activeTrialGrant = planByCode.get(platformCfg.trialGrantPlanCode) ?? planByCode.get('GOLD');
  const currentPlan = tenant.currentPlan ?? freePlan;
  const effectivePlan = tenant.isTrialing && tenant.trialEndsAt && tenant.trialEndsAt > now
    ? activeTrialGrant ?? currentPlan
    : tenant.subscriptionStatus === 'ACTIVE' && (!tenant.currentPeriodEnd || tenant.currentPeriodEnd > now)
      ? currentPlan
      : freePlan;

  const fallbackPlan = DEFAULT_SUBSCRIPTION_PLANS[0];
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [branches, users, products, invoicesThisMonth, unreadNotifications] = await Promise.all([
    prisma.branch.count({ where: { tenantId: tenant.id, isActive: true } }),
    prisma.user.count({ where: { tenantId: tenant.id, isActive: true } }),
    prisma.product.count({ where: { tenantId: tenant.id, isActive: true } }),
    prisma.invoice.count({
      where: {
        branch: { tenantId: tenant.id },
        createdAt: { gte: monthStart },
      },
    }),
    prisma.subscriptionNotification.findMany({
      where: { tenantId: tenant.id, readAt: null },
      orderBy: { sentAt: 'desc' },
      take: 10,
      select: { id: true, type: true, title: true, message: true, sentAt: true },
    }),
  ]);

  return {
    tenantId: tenant.id,
    tenantName: tenant.name,
    isActive: tenant.isActive,
    currentPlanCode: currentPlan?.code ?? 'FREE',
    currentPlanName: currentPlan?.name ?? 'Free',
    effectivePlanCode: effectivePlan?.code ?? 'FREE',
    effectivePlanName: effectivePlan?.name ?? 'Free',
    subscriptionStatus: tenant.subscriptionStatus,
    isTrialing: tenant.isTrialing && !!tenant.trialEndsAt && tenant.trialEndsAt > now,
    trialUsed: Boolean(tenant.trialUsed || tenant.trialStartsAt),
    trialDaysTotal,
    trialDaysRemaining,
    trialStartsAt: tenant.trialStartsAt?.toISOString() ?? null,
    trialEndsAt: tenant.trialEndsAt?.toISOString() ?? null,
    currentPeriodStart: tenant.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd: tenant.currentPeriodEnd?.toISOString() ?? null,
    features: effectivePlan ? normalizeFeatures(effectivePlan.features) : fallbackPlan.features,
    limits: effectivePlan ? normalizeLimits(effectivePlan.limits) : fallbackPlan.limits,
    usage: { branches, users, products, invoicesThisMonth },
    unreadNotifications: unreadNotifications.map((n) => ({ ...n, sentAt: n.sentAt.toISOString() })),
  };
}
