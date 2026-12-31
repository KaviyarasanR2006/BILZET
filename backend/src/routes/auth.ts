import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { generateOtpCode, generateSessionToken, hashOtp, hashPassword, hashSessionToken, verifyOtpHash, verifyPassword, renderTemplate } from '../lib/crypto.js';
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

const PasswordLoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(200),
  password: z.string().min(1, 'Password is required.').max(200),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().max(200).optional().default(''),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(200),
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

    if (!delivery.delivered) {
      if (env.IS_PROD || delivery.mode === 'error') {
        throw new AppError(
          503,
          delivery.error
            ? `Email delivery failed: ${delivery.error}`
            : 'Email delivery service is currently unavailable. Contact administrator.',
          'SMTP_UNAVAILABLE'
        );
      }
    }

    const hintMsg =
      !env.IS_PROD && delivery.mode === 'mailpit'
        ? 'OTP sent to the local Mailpit test inbox (http://localhost:8025). Configure real SMTP credentials in backend/.env to deliver to Gmail.'
        : !env.IS_PROD && delivery.mode === 'dev_console'
          ? 'Development mode: check backend console for the 6-digit OTP.'
          : 'A 6-digit verification code has been sent to your email.';

    res.json({
      success: true,
      data: {
        message: hintMsg,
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

    if (!delivery.delivered) {
      if (env.IS_PROD || delivery.mode === 'error') {
        throw new AppError(
          503,
          delivery.error
            ? `Email delivery failed: ${delivery.error}`
            : 'Email delivery service is currently unavailable. Contact administrator.',
          'SMTP_UNAVAILABLE'
        );
      }
    }

    const hintMsg =
      !env.IS_PROD && delivery.mode === 'mailpit'
        ? `Verification OTP sent to the local Mailpit test inbox (http://localhost:8025). Verify to launch your FREE ${platform.defaultTrialDays}-day Gold trial. Configure real SMTP credentials in backend/.env to deliver to external inboxes.`
        : !env.IS_PROD && delivery.mode === 'dev_console'
          ? `Development mode: check backend console for the 6-digit OTP to launch your FREE ${platform.defaultTrialDays}-day Gold trial.`
          : `Verification OTP sent! Verify to launch your FREE ${platform.defaultTrialDays}-day Gold trial.`;

    res.json({
      success: true,
      data: {
        message: hintMsg,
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

    // Self-service SaaS Business Registration: start on FREE plan (30-day Gold trial is optional & user-activated!)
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
        prisma.role.findUnique({ where: { key: 'ADMIN' } }),
      ]);
      const fallbackRole = ownerRole ?? (await prisma.role.findUnique({ where: { key: 'STORE_ADMIN' } }));
      if (!fallbackRole) {
        throw new AppError(500, 'Default ADMIN role missing. Run database seed.', 'ROLE_MISSING');
      }

      const now = new Date();
      const trialDays = platform.defaultTrialDays || 30;
      const autoTrial = Boolean((platform as any).autoStartTrialOnSignup);
      const trialEndsAt = autoTrial ? new Date(now.getTime() + trialDays * 86400 * 1000) : null;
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
            subscriptionStatus: autoTrial ? 'TRIAL' : 'ACTIVE',
            isTrialing: autoTrial,
            trialUsed: autoTrial,
            trialStartsAt: autoTrial ? now : null,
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
              status: 'ACTIVE',
              isTrial: false,
              startsAt: now,
              source: 'SIGNUP_FREE',
              notes: `Started on ₹0 Free plan. Optional ${trialDays}-day Gold trial available anytime.`,
            },
          });
        }

        await tx.subscriptionNotification.create({
          data: {
            tenantId: tenant.id,
            type: 'WELCOME_FREE',
            channel: 'IN_APP',
            title: 'Welcome to BILZET!',
            message: `Your shop "${reg.businessName}" is ready on the Free plan. You can activate your optional ${trialDays}-day Gold Premium trial anytime from the Dashboard or Subscription page.`,
          },
        });

        return tx.user.create({
          data: {
            tenantId: tenant.id,
            email: normalizedEmail,
            name: reg.ownerName,
            phone: reg.phone || null,
            branchId: branch.id,
            roleId: fallbackRole.id,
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
        subject: `Welcome to BILZET — Your Shop Account Is Ready!`,
        text: `Hello ${reg.ownerName},\n\nYour business "${reg.businessName}" is now live on the FREE plan (₹0).\nYou can activate your optional ${trialDays}-day Gold Premium trial anytime from the Dashboard — no card required and no automatic deduction.`,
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
            mustChangePassword: Boolean(user.mustChangePassword),
            permissions: user.role.permissions.map((rp) => rp.permission.key),
          },
      },
    });
  })
);

authRouter.post(
  '/login-password',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = PasswordLoginSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        role: { include: { permissions: { include: { permission: true } } } },
        branch: true,
      },
    });

    if (!user || !user.isActive || !user.role.isActive || !user.passwordHash) {
      await recordLoginActivity({
        req,
        userId: user?.id ?? null,
        email: normalizedEmail,
        event: 'PASSWORD_LOGIN_FAILED',
        metadata: { reason: user && !user.passwordHash ? 'password_not_set' : 'invalid_credentials' },
      });
      throw new AppError(401, 'Invalid email or password. If you use OTP-only login, switch to Email OTP.', 'INVALID_CREDENTIALS');
    }

    if (!verifyPassword(password, user.passwordHash)) {
      await recordLoginActivity({
        req,
        userId: user.id,
        email: normalizedEmail,
        event: 'PASSWORD_LOGIN_FAILED',
        metadata: { reason: 'wrong_password' },
      });
      throw new AppError(401, 'Invalid email or password.', 'INVALID_CREDENTIALS');
    }

    let defaultBranchId = user.branchId;
    if (!defaultBranchId) {
      const firstBranch = await prisma.branch.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } });
      defaultBranchId = firstBranch?.id ?? null;
    }

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);

    await prisma.$transaction([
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
      event: 'PASSWORD_LOGIN_SUCCESS',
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
          mustChangePassword: Boolean(user.mustChangePassword),
          permissions: user.role.permissions.map((rp) => rp.permission.key),
        },
      },
    });
  })
);

authRouter.post(
  '/change-password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = ChangePasswordSchema.parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.auth!.userId } });
    if (!user) throw new AppError(404, 'User not found.', 'NOT_FOUND');

    if (user.passwordHash) {
      if (!currentPassword || !verifyPassword(currentPassword, user.passwordHash)) {
        throw new AppError(400, 'Current password is incorrect.', 'INVALID_CURRENT_PASSWORD');
      }
      if (currentPassword === newPassword) {
        throw new AppError(400, 'New password must be different from your current password.', 'SAME_PASSWORD');
      }
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: hashPassword(newPassword),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      },
    });

    await recordLoginActivity({
      req,
      userId: user.id,
      email: user.email,
      event: 'PASSWORD_CHANGED',
    });

    res.json({ success: true, data: { changed: true, mustChangePassword: false } });
  })
);

// ---- Forgot Password via Email OTP ----
const ForgotResetSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(200),
  otp: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code.'),
  newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(200),
});

authRouter.post(
  '/forgot-password-otp',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const { email } = RequestOtpSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail }, include: { role: true } });

    const latestOtp = await prisma.otpCode.findFirst({
      where: { email: normalizedEmail, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (latestOtp && latestOtp.resendAvailableAt > new Date()) {
      const waitSeconds = Math.ceil((latestOtp.resendAvailableAt.getTime() - Date.now()) / 1000);
      throw new AppError(429, `Please wait ${waitSeconds} seconds before requesting another OTP.`, 'OTP_COOLDOWN');
    }

    if (!user || !user.isActive || !user.role.isActive) {
      res.json({
        success: true,
        data: {
          message: 'If this email is registered and active, a password reset OTP has been sent.',
          resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        },
      });
      return;
    }

    await prisma.otpCode.updateMany({ where: { email: normalizedEmail, consumedAt: null }, data: { consumedAt: new Date() } });
    const otp = generateOtpCode();
    await prisma.otpCode.create({
      data: {
        email: normalizedEmail,
        userId: user.id,
        codeHash: hashOtp(normalizedEmail, otp),
        expiresAt: new Date(Date.now() + env.OTP_TTL_MINUTES * 60 * 1000),
        resendAvailableAt: new Date(Date.now() + env.OTP_RESEND_COOLDOWN_SECONDS * 1000),
        ipAddress: req.ip ?? null,
        userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
      },
    });

    const delivery = await sendEmail({
      to: normalizedEmail,
      subject: 'BILZET - Password Reset Verification Code',
      text: `Hello ${user.name},\n\nYour password reset OTP is: ${otp}\nIt expires in ${env.OTP_TTL_MINUTES} minutes. If you did not request a reset, ignore this message.`,
    });

    if (!delivery.delivered && (env.IS_PROD || delivery.mode === 'error')) {
      throw new AppError(503, delivery.error ? `Email delivery failed: ${delivery.error}` : 'Email delivery service unavailable.', 'SMTP_UNAVAILABLE');
    }

    res.json({
      success: true,
      data: {
        message: !env.IS_PROD && delivery.mode === 'mailpit'
          ? 'Reset OTP sent to local Mailpit inbox (http://localhost:8025).'
          : !env.IS_PROD && delivery.mode === 'dev_console'
            ? 'Development mode: check backend console for the 6-digit reset OTP.'
            : 'If this email is registered, a 6-digit password reset OTP has been sent.',
        resendAfterSeconds: env.OTP_RESEND_COOLDOWN_SECONDS,
        deliveryMode: env.IS_PROD ? undefined : delivery.mode,
      },
    });
  })
);

authRouter.post(
  '/reset-password',
  otpLimiter,
  asyncHandler(async (req, res) => {
    const { email, otp, newPassword } = ForgotResetSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const record = await prisma.otpCode.findFirst({
      where: { email: normalizedEmail, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!record) throw new AppError(401, 'No active reset OTP found. Request a new code.', 'OTP_MISSING');
    if (record.expiresAt <= new Date()) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
      throw new AppError(401, 'OTP expired. Please request a new reset code.', 'OTP_EXPIRED');
    }
    if (record.attempts >= env.OTP_MAX_ATTEMPTS) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } });
      throw new AppError(429, 'Too many invalid attempts. Request a new code.', 'OTP_LOCKED');
    }
    if (!verifyOtpHash(normalizedEmail, otp, record.codeHash)) {
      await prisma.otpCode.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
      throw new AppError(401, 'Invalid OTP code. Please try again.', 'OTP_INVALID');
    }

    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user || !user.isActive) throw new AppError(404, 'Account not found or inactive.', 'NOT_FOUND');

    await prisma.$transaction([
      prisma.otpCode.update({ where: { id: record.id }, data: { consumedAt: new Date() } }),
      prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: hashPassword(newPassword), mustChangePassword: false, passwordChangedAt: new Date() },
      }),
      prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);

    await recordLoginActivity({ req, userId: user.id, email: normalizedEmail, event: 'PASSWORD_CHANGED', metadata: { via: 'forgot_password_otp' } });
    res.json({ success: true, data: { reset: true, message: 'Password reset successfully. Please sign in.' } });
  })
);

// ============================================================================
// GOOGLE OAUTH 2.0 ("Continue with Google" — Secure Server-Side Verification)
// ============================================================================

authRouter.get(
  '/google/status',
  (_req, res) => {
    res.json({
      success: true,
      data: {
        configured: env.GOOGLE_OAUTH_CONFIGURED,
        redirectUri: env.GOOGLE_REDIRECT_URI,
      },
    });
  }
);

authRouter.get(
  '/google',
  (_req, res) => {
    if (!env.GOOGLE_OAUTH_CONFIGURED) {
      res.status(503).json({
        success: false,
        error: {
          code: 'GOOGLE_OAUTH_NOT_CONFIGURED',
          message: 'Google OAuth credentials (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET) are not configured in backend/.env yet.',
        },
      });
      return;
    }
    const state = crypto.randomBytes(24).toString('base64url');
    res.cookie('rpos_oauth_state', state, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000,
      path: '/',
    });
    const params = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      prompt: 'select_account',
      access_type: 'online',
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }
);

authRouter.get(
  '/google/callback',
  asyncHandler(async (req, res) => {
    const appOrigin = env.APP_ORIGIN.split(',')[0].trim() || 'http://localhost:5173';
    const failRedirect = (reason: string) => res.redirect(`${appOrigin}/?authError=${encodeURIComponent(reason)}`);

    if (!env.GOOGLE_OAUTH_CONFIGURED) {
      failRedirect('Google OAuth is not configured on the server.');
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const cookieState = req.cookies?.rpos_oauth_state || '';
    res.clearCookie('rpos_oauth_state', { path: '/' });

    if (!code || !state || !cookieState || state !== cookieState) {
      await recordLoginActivity({ req, email: 'google-oauth', event: 'GOOGLE_LOGIN_FAILED', metadata: { reason: 'invalid_state' } });
      failRedirect('Google sign-in security verification failed. Please try again.');
      return;
    }

    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: env.GOOGLE_REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    });
    const tokenJson = (await tokenResp.json().catch(() => ({}))) as any;
    if (!tokenResp.ok || !tokenJson.id_token) {
      await recordLoginActivity({ req, email: 'google-oauth', event: 'GOOGLE_LOGIN_FAILED', metadata: { reason: 'token_exchange_failed' } });
      failRedirect('Unable to verify Google authorization code.');
      return;
    }

    const infoResp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(tokenJson.id_token)}`);
    const profile = (await infoResp.json().catch(() => ({}))) as any;
    if (!infoResp.ok || profile.aud !== env.GOOGLE_CLIENT_ID || !profile.email || profile.email_verified !== 'true') {
      await recordLoginActivity({ req, email: String(profile.email || 'google-oauth'), event: 'GOOGLE_LOGIN_FAILED', metadata: { reason: 'unverified_or_aud_mismatch' } });
      failRedirect('Google email could not be verified.');
      return;
    }

    const normalizedEmail = String(profile.email).toLowerCase();
    const displayName = String(profile.name || normalizedEmail.split('@')[0]).slice(0, 120);
    const googleSub = String(profile.sub || '');

    let user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: { role: { include: { permissions: { include: { permission: true } } } }, branch: true },
    });

    const allowedSuperAdmin = (env.SUPER_ADMIN_EMAIL || '').toLowerCase();

    if (!user) {
      const [platform, freePlan, adminRole, superRole] = await Promise.all([
        getPlatformConfig(),
        prisma.subscriptionPlan.findUnique({ where: { code: 'FREE' } }),
        prisma.role.findUnique({ where: { key: 'ADMIN' } }),
        prisma.role.findUnique({ where: { key: 'SUPER_ADMIN' } }),
      ]);

      if (allowedSuperAdmin && normalizedEmail === allowedSuperAdmin && superRole) {
        user = await prisma.user.create({
          data: {
            email: normalizedEmail,
            name: displayName,
            roleId: superRole.id,
            authProvider: 'GOOGLE',
            googleSub: googleSub || null,
            emailVerified: true,
            isActive: true,
          },
          include: { role: { include: { permissions: { include: { permission: true } } } }, branch: true },
        });
      } else {
        const ownerRole = adminRole ?? (await prisma.role.findUnique({ where: { key: 'STORE_ADMIN' } }));
        if (!ownerRole) {
          failRedirect('System roles not initialized.');
          return;
        }
        const now = new Date();
        const trialDays = platform.defaultTrialDays || 30;
        const autoTrial = Boolean((platform as any).autoStartTrialOnSignup);
        const trialEndsAt = autoTrial ? new Date(now.getTime() + trialDays * 86400 * 1000) : null;
        const randSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
        const slugBase = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 28) || 'shop';

        user = await prisma.$transaction(async (tx) => {
          const tenant = await tx.tenant.create({
            data: {
              slug: `${slugBase}-${randSuffix.toLowerCase()}`,
              name: `${displayName}'s Shop`,
              ownerEmail: normalizedEmail,
              isActive: true,
              currentPlanId: freePlan?.id ?? null,
              subscriptionStatus: autoTrial ? 'TRIAL' : 'ACTIVE',
              isTrialing: autoTrial,
              trialUsed: autoTrial,
              trialStartsAt: autoTrial ? now : null,
              trialEndsAt,
            },
          });
          const branch = await tx.branch.create({
            data: {
              tenantId: tenant.id,
              code: `BR-${randSuffix}`,
              name: `${displayName}'s Shop`,
              email: normalizedEmail,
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
                status: autoTrial ? 'TRIAL' : 'ACTIVE',
                isTrial: autoTrial,
                startsAt: now,
                endsAt: trialEndsAt,
                source: 'GOOGLE_SIGNUP',
                notes: autoTrial ? `Google signup with ${trialDays}-day free Premium trial.` : 'Google signup on Free plan.',
              },
            });
          }
          return tx.user.create({
            data: {
              tenantId: tenant.id,
              branchId: branch.id,
              email: normalizedEmail,
              name: displayName,
              roleId: ownerRole.id,
              authProvider: 'GOOGLE',
              googleSub: googleSub || null,
              emailVerified: true,
              isActive: true,
            },
            include: { role: { include: { permissions: { include: { permission: true } } } }, branch: true },
          });
        });
      }
    } else {
      if (!user.isActive || !user.role.isActive) {
        failRedirect('Your account has been disabled.');
        return;
      }
      if (!user.googleSub && googleSub) {
        await prisma.user.update({ where: { id: user.id }, data: { googleSub, emailVerified: true } });
      }
    }

    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);
    await prisma.$transaction([
      prisma.session.create({
        data: {
          tokenHash,
          userId: user.id,
          activeBranchId: user.branchId,
          expiresAt,
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
        },
      }),
      prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    ]);

    await recordLoginActivity({ req, userId: user.id, email: normalizedEmail, event: 'GOOGLE_LOGIN_SUCCESS' });
    res.cookie(SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      secure: env.COOKIE_SECURE,
      sameSite: env.COOKIE_SAME_SITE,
      maxAge: env.SESSION_TTL_HOURS * 3600 * 1000,
      path: '/',
    });
    res.redirect(appOrigin);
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
          dealerId: auth.dealerId,
          email: auth.email,
          name: auth.name,
          roleKey: auth.roleKey,
          roleName: auth.roleName,
          branchId: auth.branchId,
          activeBranchId: auth.activeBranchId,
          preferredLocale: auth.preferredLocale,
          mustChangePassword: auth.mustChangePassword,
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
