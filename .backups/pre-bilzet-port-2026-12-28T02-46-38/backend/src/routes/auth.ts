import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { generateOtpCode, generateSessionToken, hashOtp, hashSessionToken, verifyOtpHash, renderTemplate } from '../lib/crypto.js';
import { sendEmail } from '../lib/email.js';
import { recordLoginActivity } from '../lib/audit.js';
import { getActiveAppConfig, getMergedTranslations } from '../lib/configService.js';
import { getPlatformConfig, getTenantEntitlements } from '../lib/entitlements.js';
import { requireAuth, requirePermission, SESSION_COOKIE_NAME } from '../middleware/auth.js';
import crypto from 'node:crypto';

export const authRouter = Router();

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.OTP_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many OTP requests. Please wait before trying again.' },
  },
});

const RequestOtpSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(200),
});

const RegisterOtpSchema = z.object({
  businessName: z.string().trim().min(2, 'Business name is required.').max(120),
  ownerName: z.string().trim().min(2, 'Owner name is required.').max(120),
  email: z.string().trim().email('Please enter a valid email address.').max(200),
  phone: z.string().trim().max(25).optional().default(''),
  city: z.string().trim().max(80).optional().default(''),
  stateCode: z.string().trim().max(4).optional().default('33'),
  gstin: z.string().trim().max(20).optional().default(''),
});

const VerifyOtpSchema = z.object({
  email: z.string().trim().email().max(200),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code.'),
});

const SwitchBranchSchema = z.object({
  branchId: z.string().min(1),
});

const UpdateLocaleSchema = z.object({
  locale: z.enum(['en', 'ta']),
});

// Public bootstrap endpoint for login page branding + EN/TA translations (no sensitive data)
authRouter.get(
  '/bootstrap',
  asyncHandler(async (_req, res) => {
    const config = await getActiveAppConfig();
    const translations = await getMergedTranslations(config);
    res.json({
      success: true,
      data: {
        themeConfig: config.themeConfig,
        defaultLocale: config.billingRules.locale,
        translations,
      },
    });
  })
);

authRouter.post(
  '/request-otp',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const { email } = RequestOtpSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { role: true },
    });

    // Check resend cooldown on the latest unconsumed OTP
    const latestOtp = await prisma.otpCode.findFirst({
      where: { email: normalizedEmail, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (latestOtp && latestOtp.resendAvailableAt > new Date()) {
      const waitSeconds = Math.ceil((latestOtp.resendAvailableAt.getTime() - Date.now()) / 1000);
      await recordLoginActivity({
        req,
        userId: user?.id,
        email: normalizedEmail,
        event: 'OTP_RATE_LIMITED',
        metadata: { waitSeconds },
      });
      throw new AppError(
        429,
        `Please wait ${waitSeconds} seconds before requesting another OTP.`,
        'OTP_COOLDOWN',
        { retryAfterSeconds: waitSeconds }
      );
    }

    // Do not leak account existence cleanly; only actually create/email OTP for active users
    if (!user || !user.isActive || !user.role.isActive) {
      await recordLoginActivity({
        req,
        userId: user?.id ?? null,
        email: normalizedEmail,
        event: 'OTP_REQUESTED',
        metadata: { status: 'ignored_inactive_or_missing' },
      });
      res.json({
        success: true,
        data: {
          message: 'If this email is registered and active, a 6-digit OTP has been sent.',
          resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
          expiresInSeconds: env.OTP_TTL_MINUTES * 60,
        },
      });
      return;
    }

    // Invalidate previous active OTPs for this email
    await prisma.otpCode.updateMany({
      where: { email: normalizedEmail, consumedAt: null },
      data: { consumedAt: new Date() },
    });

    const otp = generateOtpCode();
    const expiresAt = new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000);
    const resendAvailableAt = new Date(Date.now() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000);

    await prisma.otpCode.create({
      data: {
        email: normalizedEmail,
        userId: user.id,
        codeHash: hashOtp(normalizedEmail, otp),
        expiresAt,
        resendAvailableAt,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      },
    });

    const config = await getActiveAppConfig();
    const vars = {
      businessName: config.themeConfig.businessName,
      name: user.name,
      otp,
      ttlMinutes: env.OTP_TTL_MINUTES,
    };
    const subject = renderTemplate(config.notificationTemplates.otpEmailSubject, vars);
    const text = renderTemplate(config.notificationTemplates.otpEmailBody, vars);

    const delivery = await sendEmail({ to: normalizedEmail, subject, text });

    await recordLoginActivity({
      req,
      userId: user.id,
      email: normalizedEmail,
      event: 'OTP_REQUESTED',
      metadata: { deliveryMode: delivery.mode, delivered: delivery.delivered },
    });

    if (!delivery.delivered && env.IS_PROD) {
      throw new AppError(503, 'Email delivery service is currently unavailable. Contact administrator.', 'SMTP_UNAVAILABLE');
    }

    res.json({
      success: true,
      data: {
        message: 'A 6-digit verification code has been sent to your email.',
        resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds: env.OTP_TTL_MINUTES * 60,
        deliveryMode: env.IS_PROD ? undefined : delivery.mode,
      },
    });
  })
);

authRouter.post(
  '/register-otp',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const data = RegisterOtpSchema.parse(req.body);
    const normalizedEmail = data.email.toLowerCase();

    const existingUser = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existingUser) {
      throw new AppError(409, 'An account with this email already exists. Please sign in instead.', 'EMAIL_EXISTS');
    }

    const latestOtp = await prisma.otpCode.findFirst({
      where: { email: normalizedEmail, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (latestOtp && latestOtp.resendAvailableAt > new Date()) {
      const waitSeconds = Math.ceil((latestOtp.resendAvailableAt.getTime() - Date.now()) / 1000);
      throw new AppError(429, `Please wait ${waitSeconds} seconds before requesting another OTP.`, 'OTP_COOLDOWN');
    }

    await prisma.otpCode.updateMany({ where: { email: normalizedEmail, consumedAt: null }, data: { consumedAt: new Date() } });

    const otp = generateOtpCode();
    const expiresAt = new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000);
    const resendAvailableAt = new Date(Date.now() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000);

    await prisma.otpCode.create({
      data: {
        email: normalizedEmail,
        codeHash: hashOtp(normalizedEmail, otp),
        registrationData: data as any,
        expiresAt,
        resendAvailableAt,
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      },
    });

    const config = await getActiveAppConfig();
    const platform = await getPlatformConfig();
    const delivery = await sendEmail({
      to: normalizedEmail,
      subject: `Verify your email to start your ${platform.defaultTrialDays}-day free trial — ${config.themeConfig.businessName}`,
      text: `Hello ${data.ownerName},\n\nWelcome to ${config.themeConfig.businessName}! Your verification OTP to activate "${data.businessName}" with a FREE ${platform.defaultTrialDays}-day Gold Premium trial (₹0, no card required) is: ${otp}\n\nThis code expires in ${env.OTP_TTL_MINUTES} minutes.`,
    });

    await recordLoginActivity({
      req,
      email: normalizedEmail,
      event: 'OTP_REQUESTED',
      metadata: { registration: true, businessName: data.businessName, deliveryMode: delivery.mode },
    });

    if (!delivery.delivered && env.IS_PROD) {
      throw new AppError(503, 'Email delivery service is currently unavailable.', 'SMTP_UNAVAILABLE');
    }

    res.json({
      success: true,
      data: {
        message: `Verification OTP sent! Verify to launch your FREE ${platform.defaultTrialDays}-day Gold trial.`,
        resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds: env.OTP_TTL_MINUTES * 60,
        deliveryMode: env.IS_PROD ? undefined : delivery.mode,
      },
    });
  })
);

authRouter.post(
  '/verify-otp',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const { email, otp } = VerifyOtpSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const record = await prisma.otpCode.findFirst({
      where: { email: normalizedEmail, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });

    if (!record) {
      await recordLoginActivity({ req, email: normalizedEmail, event: 'OTP_FAILED', metadata: { reason: 'no_active_otp' } });
      throw new AppError(401, 'No active OTP found. Please request a new code.', 'OTP_MISSING');
    }

    if (record.expiresAt <= new Date()) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
      await recordLoginActivity({ req, userId: record.userId, email: normalizedEmail, event: 'OTP_EXPIRED' });
      throw new AppError(401, 'OTP has expired. Please request a new code.', 'OTP_EXPIRED');
    }

    if (record.attempts >= env.OTP_MAX_ATTEMPTS) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
      await recordLoginActivity({ req, userId: record.userId, email: normalizedEmail, event: 'OTP_FAILED', metadata: { reason: 'max_attempts' } });
      throw new AppError(429, 'Maximum verification attempts exceeded. Request a new OTP.', 'OTP_LOCKED');
    }

    const valid = verifyOtpHash(normalizedEmail, otp, record.codeHash);
    if (!valid) {
      await prisma.otpCode.update({
        where: { id: record.id },
        data: { attempts: { increment: 1 } },
      });
      await recordLoginActivity({
        req,
        userId: record.userId,
        email: normalizedEmail,
        event: 'OTP_FAILED',
        metadata: { attempt: record.attempts + 1 },
      });
      throw new AppError(401, 'Invalid OTP code. Please try again.', 'OTP_INVALID');
    }

    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        role: { include: { permissions: { include: { permission: true } } } },
        branch: true,
      },
    });

    // Self-service SaaS Business Registration: provision Tenant + FREE 30-day Gold Trial on OTP verify!
    if (!user && record.registrationData && typeof record.registrationData === 'object') {
      const reg = record.registrationData as {
        businessName: string;
        ownerName: string;
        phone?: string;
        city?: string;
        stateCode?: string;
        gstin?: string;
      };
      const [platform, freePlan, ownerRole] = await Promise.all([
        getPlatformConfig(),
        prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } }),
        prisma.role.findUnique({ where: { key: 'STORE_ADMIN' } }),
      ]);
      if (!ownerRole) {
        throw new AppError(500, 'Default STORE_ADMIN role missing. Run database seed.', 'ROLE_MISSING');
      }

      const now = new Date();
      const trialDays = platform.defaultTrialDays || 30;
      const trialEndsAt = new Date(now.getTime() + trialDays * 86400 * 1000);
      const slugBase = reg.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'biz';
      const randSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();

      user = await prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: {
            slug: `${slugBase}-${randSuffix.toLowerCase()}`,
            name: reg.businessName,
            ownerEmail: normalizedEmail,
            phone: reg.phone || '',
            city: reg.city || '',
            stateCode: reg.stateCode || '33',
            gstin: reg.gstin || '',
            isActive: true,
            currentPlanId: freePlan?.id ?? null,
            subscriptionStatus: 'TRIAL',
            isTrialing: true,
            trialStartsAt: now,
            trialEndsAt,
          },
        });

        const branch = await tx.branch.create({
          data: {
            tenantId: tenant.id,
            code: `BR-${randSuffix}`,
            name: `${reg.businessName} - Main`,
            city: reg.city || '',
            stateCode: reg.stateCode || '33',
            phone: reg.phone || '',
            email: normalizedEmail,
            gstin: reg.gstin || '',
          },
        });

        await tx.counter.create({
          data: { branchId: branch.id, code: 'C1', name: 'Main Billing Counter', printerWidth: 80 },
        });

        if (freePlan) {
          await tx.subscription.create({
            data: {
              tenantId: tenant.id,
              planId: freePlan.id,
              status: 'TRIAL',
              isTrial: true,
              startsAt: now,
              endsAt: trialEndsAt,
              source: 'SIGNUP_TRIAL',
              notes: `Automatic ${trialDays}-day Gold Premium trial on ₹0 Free plan registration.`,
            },
          });
        }

        await tx.subscriptionNotification.create({
          data: {
            tenantId: tenant.id,
            type: 'TRIAL_STARTED',
            channel: 'IN_APP',
            title: `Welcome! Your ${trialDays}-day Gold trial is active`,
            message: `Every premium feature (barcode billing, multi-branch, analytics, exports, WhatsApp/email sharing) is unlocked free through ${trialEndsAt.toLocaleDateString('en-IN')}. No card required, no auto-charge.`,
          },
        });

        return tx.user.create({
          data: {
            tenantId: tenant.id,
            email: normalizedEmail,
            name: reg.ownerName,
            phone: reg.phone || null,
            branchId: branch.id,
            roleId: ownerRole.id,
            preferredLocale: 'en',
          },
          include: {
            role: { include: { permissions: { include: { permission: true } } } },
            branch: true,
          },
        });
      });

      sendEmail({
        to: normalizedEmail,
        subject: `Welcome to RetailPOS Enterprise — ${trialDays}-Day Gold Trial Started!`,
        text: `Hello ${reg.ownerName},\n\nYour business "${reg.businessName}" is now live on the FREE plan with full Gold Premium access for ${trialDays} days (until ${trialEndsAt.toLocaleDateString('en-IN')}).\nNo credit card required and no automatic deduction after trial.`,
      }).catch(() => {});
    }

    if (!user || !user.isActive || !user.role.isActive) {
      throw new AppError(403, 'Account is disabled or unavailable.', 'ACCOUNT_DISABLED');
    }

    // Consume OTP & create secure opaque session atomically
    let defaultBranchId = user.branchId;
    if (!defaultBranchId) {
      const firstBranch = await prisma.branch.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } });
      defaultBranchId = firstBranch?.id ?? null;
    }

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);

    await prisma.$transaction([
      prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } }),
      prisma.session.create({
        data: {
          tokenHash,
          userId: user.id,
          activeBranchId: defaultBranchId,
          expiresAt,
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
        },
      }),
      prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    ]);

    await recordLoginActivity({
      req,
      userId: user.id,
      email: normalizedEmail,
      event: 'LOGIN_SUCCESS',
    });

    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: env.COOKIE_SAME_SITE,
      maxAge: env.SESSION_TTL_HOURS * 3600 * 1000,
      path: '/',
    });

    res.json({
      success: true,
      data: {
          user: {
            id: user.id,
            tenantId: user.tenantId,
            email: user.email,
            name: user.name,
            employeeCode: user.employeeCode,
            roleKey: user.role.key,
            roleName: user.role.name,
            branchId: user.branchId,
            activeBranchId: defaultBranchId,
            preferredLocale: user.preferredLocale,
            permissions: user.role.permissions.map((rp) => rp.permission.key),
          },
      },
    });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    const canAllBranches = auth.permissions.has('admin.all_branches') || auth.roleKey === 'SUPER_ADMIN';
    const branchWhere = auth.tenantId
      ? (canAllBranches ? { tenantId: auth.tenantId, isActive: true } : { id: auth.branchId ?? '', isActive: true })
      : (canAllBranches ? { isActive: true } : { id: auth.branchId ?? '', isActive: true });

    const [config, branches, entitlements] = await Promise.all([
      getActiveAppConfig(),
      prisma.branch.findMany({
        where: branchWhere,
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true, city: true, stateCode: true, gstin: true, address: true, phone: true },
      }),
      auth.tenantId ? getTenantEntitlements(auth.tenantId) : Promise.resolve(null),
    ]);
    const translations = await getMergedTranslations(config);

    res.json({
      success: true,
      data: {
        user: {
          id: auth.userId,
          tenantId: auth.tenantId,
          email: auth.email,
          name: auth.name,
          roleKey: auth.roleKey,
          roleName: auth.roleName,
          branchId: auth.branchId,
          activeBranchId: auth.activeBranchId,
          preferredLocale: auth.preferredLocale,
          permissions: Array.from(auth.permissions),
        },
        branches,
        config,
        translations,
        entitlements,
      },
    });
  })
);

authRouter.post(
  '/logout',
  requireAuth,
  asyncHandler(async (req, res) => {
    const auth = req.auth!;
    await prisma.session.update({
      where: { id: auth.sessionId },
      data: { revokedAt: new Date() },
    });
    await recordLoginActivity({
      req,
      userId: auth.userId,
      email: auth.email,
      event: 'LOGOUT',
    });
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.json({ success: true, data: { message: 'Signed out successfully.' } });
  })
);

authRouter.patch(
  '/active-branch',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { branchId } = SwitchBranchSchema.parse(req.body);
    const auth = req.auth!;
    if (auth.roleKey !== 'SUPER_ADMIN' && !auth.permissions.has('admin.all_branches')) {
      throw new AppError(403, 'You can only access your assigned branch.', 'BRANCH_ISOLATION_DENIED');
    }
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) {
      throw new AppError(404, 'Branch not found or inactive.', 'NOT_FOUND');
    }
    await prisma.session.update({
      where: { id: auth.sessionId },
      data: { activeBranchId: branchId },
    });
    res.json({ success: true, data: { activeBranchId: branchId } });
  })
);

authRouter.patch(
  '/locale',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { locale } = UpdateLocaleSchema.parse(req.body);
    await prisma.user.update({
      where: { id: req.auth!.userId },
      data: { preferredLocale: locale },
    });
    res.json({ success: true, data: { locale } });
  })
);

authRouter.get(
  '/login-activity',
  requireAuth,
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const limit = Math.min(200, Number(req.query.limit) || 50);
    const emailFilter = typeof req.query.email === 'string' ? req.query.email.trim() : undefined;
    const logs = await prisma.loginActivity.findMany({
      where: emailFilter ? { email: { contains: emailFilter, mode: 'insensitive' } } : {},
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { user: { select: { name: true, role: { select: { name: true } } } } },
    });
    res.json({ success: true, data: logs });
  })
);
