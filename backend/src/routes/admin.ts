import { Router } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission } from '../middleware/auth.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import { getActiveAppConfig, getMergedTranslations } from '../lib/configService.js';
import { DEFAULT_APP_CONFIG } from '../config/defaults.js';
import { recordAudit } from '../lib/audit.js';

export const adminRouter = Router();
adminRouter.use(requireAuth);

// Safe logo upload configuration (strict MIME & extension allowlist)
if (!fs.existsSync(env.UPLOAD_ABS_DIR)) {
  fs.mkdirSync(env.UPLOAD_ABS_DIR, { recursive: true });
}

const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const logoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, env.UPLOAD_ABS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `brand-${crypto.randomUUID()}${ALLOWED_IMAGE_EXT.has(ext) ? ext : '.png'}`);
  },
});

const uploadLogo = multer({
  storage: logoStorage,
  limits: { fileSize: env.MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype) || !ALLOWED_IMAGE_EXT.has(ext)) {
      cb(new AppError(400, 'Only PNG, JPG, or WebP images are permitted.', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

const safeColor = z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code');
const safeFont = z.enum(['Inter', 'Plus Jakarta Sans', 'Noto Sans Tamil', 'system-ui']);

const SaveConfigSchema = z.object({
  summary: z.string().trim().min(1).max(200).default('Configuration update'),
  labelOverrides: z
    .object({
      en: z.record(z.string().max(120), z.string().max(300)).default({}),
      ta: z.record(z.string().max(120), z.string().max(300)).default({}),
    })
    .optional(),
  fieldRules: z
    .record(z.string().max(60), z.record(z.string().max(60), z.object({ required: z.boolean(), visible: z.boolean() })))
    .optional(),
  enabledModules: z.record(z.string().max(60), z.boolean()).optional(),
  dashboardWidgets: z
    .array(
      z.object({
        id: z.string().max(60),
        titleKey: z.string().max(120),
        visible: z.boolean(),
        order: z.number().int().min(0).max(100),
        size: z.enum(['sm', 'md', 'lg', 'full']),
      })
    )
    .optional(),
  navMenus: z
    .array(
      z.object({
        id: z.string().max(60),
        labelKey: z.string().max(120),
        path: z.string().max(120),
        icon: z.string().max(60),
        module: z.string().max(60),
        permission: z.string().max(80),
        visible: z.boolean(),
        order: z.number().int().min(0).max(100),
      })
    )
    .optional(),
  themeConfig: z
    .object({
      businessName: z.string().trim().min(1).max(120),
      tagline: z.string().max(200).default(''),
      logoUrl: z.string().max(500).default(''),
      mode: z.enum(['light', 'dark']),
      primaryColor: safeColor,
      accentColor: safeColor,
      fontFamily: safeFont,
      borderRadius: z.enum(['0.25rem', '0.5rem', '0.75rem', '1rem']),
      compactDensity: z.boolean().default(false),
    })
    .optional(),
  billingRules: z
    .object({
      currency: z.string().trim().min(1).max(10),
      currencySymbol: z.string().trim().min(1).max(8),
      locale: z.enum(['en', 'ta']),
      taxInclusiveDefault: z.boolean(),
      allowNegativeStock: z.boolean(),
      roundingMode: z.enum(['NONE', 'NEAREST_RUPEE', 'NEAREST_0_50']),
      invoicePrefix: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9]+$/),
      maxCashierDiscountPct: z.number().min(0).max(100),
      defaultReturnWindowDays: z.number().int().min(0).max(365),
      loyaltyEarnPer100: z.number().min(0).max(100),
      loyaltyPointValue: z.number().min(0).max(100),
      paymentMethods: z.array(
        z.object({
          code: z.string().trim().min(1).max(30).regex(/^[A-Z0-9_]+$/),
          label: z.string().trim().min(1).max(60),
          enabled: z.boolean(),
          requiresReference: z.boolean(),
          isCredit: z.boolean().optional(),
        })
      ),
      returnPolicy: z.string().max(1000),
      invoiceFooter: z.string().max(500),
      paymentInstructions: z.string().max(500).optional().default(''),
      autoEmailInvoice: z.boolean().optional().default(false),
      enableInterStateGst: z.boolean(),
      requireCounterSession: z.boolean(),
    })
    .optional(),
  invoiceTemplate: z
    .object({
      defaultFormat: z.enum(['THERMAL_80', 'THERMAL_58', 'A4']),
      headerTitle: z.string().max(80),
      showLogo: z.boolean(),
      showGstin: z.boolean(),
      showHsn: z.boolean(),
      showMrp: z.boolean(),
      showDiscount: z.boolean(),
      showTaxBreakdown: z.boolean(),
      showCashier: z.boolean(),
      showCustomerDetails: z.boolean(),
      showBarcode: z.boolean(),
      showLoyaltySummary: z.boolean(),
      showReturnPolicy: z.boolean(),
      customLabels: z.record(z.string().max(60), z.string().max(120)),
    })
    .optional(),
  notificationTemplates: z
    .object({
      otpEmailSubject: z.string().max(200),
      otpEmailBody: z.string().max(2000),
      invoiceEmailSubject: z.string().max(200),
      invoiceEmailBody: z.string().max(2000),
      whatsappInvoiceTemplate: z.string().max(1000),
      lowStockAlertTemplate: z.string().max(1000),
    })
    .optional(),
});

// ---- App Configuration & Version History ----
adminRouter.get(
  '/config',
  requirePermission('admin.config'),
  asyncHandler(async (_req, res) => {
    const active = await getActiveAppConfig();
    const translations = await getMergedTranslations(active);
    res.json({ success: true, data: { active, defaults: DEFAULT_APP_CONFIG, translations } });
  })
);

adminRouter.post(
  '/config',
  requirePermission('admin.config'),
  asyncHandler(async (req, res) => {
    const parsed = SaveConfigSchema.parse(req.body);
    const current = await getActiveAppConfig();

    const merged = {
      labelOverrides: parsed.labelOverrides ?? current.labelOverrides,
      fieldRules: parsed.fieldRules ?? current.fieldRules,
      enabledModules: parsed.enabledModules ?? current.enabledModules,
      dashboardWidgets: parsed.dashboardWidgets ?? current.dashboardWidgets,
      navMenus: parsed.navMenus ?? current.navMenus,
      themeConfig: parsed.themeConfig ?? current.themeConfig,
      billingRules: parsed.billingRules ?? current.billingRules,
      invoiceTemplate: parsed.invoiceTemplate ?? current.invoiceTemplate,
      notificationTemplates: parsed.notificationTemplates ?? current.notificationTemplates,
    };

    const created = await prisma.$transaction(async (tx) => {
      await tx.appConfig.updateMany({
        where: { scope: 'GLOBAL', isActive: true },
        data: { isActive: false },
      });
      return tx.appConfig.create({
        data: {
          scope: 'GLOBAL',
          isActive: true,
          summary: parsed.summary,
          createdById: req.auth!.userId,
          labelOverrides: merged.labelOverrides as unknown as Prisma.InputJsonValue,
          fieldRules: merged.fieldRules as unknown as Prisma.InputJsonValue,
          enabledModules: merged.enabledModules as unknown as Prisma.InputJsonValue,
          dashboardWidgets: merged.dashboardWidgets as unknown as Prisma.InputJsonValue,
          navMenus: merged.navMenus as unknown as Prisma.InputJsonValue,
          themeConfig: merged.themeConfig as unknown as Prisma.InputJsonValue,
          billingRules: merged.billingRules as unknown as Prisma.InputJsonValue,
          invoiceTemplate: merged.invoiceTemplate as unknown as Prisma.InputJsonValue,
          notificationTemplates: merged.notificationTemplates as unknown as Prisma.InputJsonValue,
        },
      });
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'CONFIG_PUBLISHED',
      entityType: 'AppConfig',
      entityId: created.id,
      before: { version: current.version },
      after: { version: created.version, summary: parsed.summary },
    });

    res.status(201).json({ success: true, data: await getActiveAppConfig() });
  })
);

adminRouter.post(
  '/config/reset',
  requirePermission('admin.config'),
  asyncHandler(async (req, res) => {
    const created = await prisma.$transaction(async (tx) => {
      await tx.appConfig.updateMany({ where: { scope: 'GLOBAL', isActive: true }, data: { isActive: false } });
      return tx.appConfig.create({
        data: {
          scope: 'GLOBAL',
          isActive: true,
          summary: 'Reset to factory defaults',
          createdById: req.auth!.userId,
          labelOverrides: DEFAULT_APP_CONFIG.labelOverrides as unknown as Prisma.InputJsonValue,
          fieldRules: DEFAULT_APP_CONFIG.fieldRules as unknown as Prisma.InputJsonValue,
          enabledModules: DEFAULT_APP_CONFIG.enabledModules as unknown as Prisma.InputJsonValue,
          dashboardWidgets: DEFAULT_APP_CONFIG.dashboardWidgets as unknown as Prisma.InputJsonValue,
          navMenus: DEFAULT_APP_CONFIG.navMenus as unknown as Prisma.InputJsonValue,
          themeConfig: DEFAULT_APP_CONFIG.themeConfig as unknown as Prisma.InputJsonValue,
          billingRules: DEFAULT_APP_CONFIG.billingRules as unknown as Prisma.InputJsonValue,
          invoiceTemplate: DEFAULT_APP_CONFIG.invoiceTemplate as unknown as Prisma.InputJsonValue,
          notificationTemplates: DEFAULT_APP_CONFIG.notificationTemplates as unknown as Prisma.InputJsonValue,
        },
      });
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'CONFIG_RESET',
      entityType: 'AppConfig',
      entityId: created.id,
    });

    res.json({ success: true, data: await getActiveAppConfig() });
  })
);

adminRouter.get(
  '/config/history',
  requirePermission('admin.config'),
  asyncHandler(async (_req, res) => {
    const versions = await prisma.appConfig.findMany({
      where: { scope: 'GLOBAL' },
      orderBy: { version: 'desc' },
      take: 50,
      select: {
        id: true,
        version: true,
        isActive: true,
        summary: true,
        createdAt: true,
        createdBy: { select: { name: true, email: true } },
      },
    });
    res.json({ success: true, data: versions });
  })
);

adminRouter.post(
  '/config/restore/:versionId',
  requirePermission('admin.config'),
  asyncHandler(async (req, res) => {
    const target = await prisma.appConfig.findUnique({ where: { id: req.params.versionId } });
    if (!target) throw new AppError(404, 'Configuration version not found.', 'NOT_FOUND');

    const restored = await prisma.$transaction(async (tx) => {
      await tx.appConfig.updateMany({ where: { scope: 'GLOBAL', isActive: true }, data: { isActive: false } });
      return tx.appConfig.create({
        data: {
          scope: 'GLOBAL',
          isActive: true,
          summary: `Restored from version v${target.version}`,
          createdById: req.auth!.userId,
          labelOverrides: target.labelOverrides as Prisma.InputJsonValue,
          fieldRules: target.fieldRules as Prisma.InputJsonValue,
          enabledModules: target.enabledModules as Prisma.InputJsonValue,
          dashboardWidgets: target.dashboardWidgets as Prisma.InputJsonValue,
          navMenus: target.navMenus as Prisma.InputJsonValue,
          themeConfig: target.themeConfig as Prisma.InputJsonValue,
          billingRules: target.billingRules as Prisma.InputJsonValue,
          invoiceTemplate: target.invoiceTemplate as Prisma.InputJsonValue,
          notificationTemplates: target.notificationTemplates as Prisma.InputJsonValue,
        },
      });
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'CONFIG_RESTORED',
      entityType: 'AppConfig',
      entityId: restored.id,
      after: { restoredFromVersion: target.version, newVersion: restored.version },
    });

    res.json({ success: true, data: await getActiveAppConfig() });
  })
);

adminRouter.post(
  '/logo',
  requirePermission('admin.config'),
  uploadLogo.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Please upload a logo image.', 'FILE_REQUIRED');
    const url = `/uploads/${req.file.filename}`;
    res.status(201).json({ success: true, data: { logoUrl: url } });
  })
);

// ---- Translations (EN & TA) ----
adminRouter.get(
  '/translations',
  requirePermission('admin.translations'),
  asyncHandler(async (_req, res) => {
    const rows = await prisma.translation.findMany({ orderBy: [{ namespace: 'asc' }, { key: 'asc' }] });
    res.json({ success: true, data: rows });
  })
);

adminRouter.put(
  '/translations',
  requirePermission('admin.translations'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      entries: z.array(
        z.object({
          locale: z.enum(['en', 'ta']),
          key: z.string().trim().min(1).max(120),
          value: z.string().max(500),
          namespace: z.string().trim().max(40).default('custom'),
        })
      ).min(1).max(500),
    });
    const { entries } = schema.parse(req.body);
    await prisma.$transaction(
      entries.map((e) =>
        prisma.translation.upsert({
          where: { locale_key: { locale: e.locale, key: e.key } },
          update: { value: e.value, namespace: e.namespace },
          create: e,
        })
      )
    );
    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'TRANSLATIONS_UPDATED',
      entityType: 'Translation',
      entityId: 'bulk',
      after: { count: entries.length },
    });
    res.json({ success: true, data: { updated: entries.length } });
  })
);

// ---- Roles & Permissions ----
adminRouter.get(
  '/roles',
  requirePermission('admin.roles'),
  asyncHandler(async (_req, res) => {
    const [roles, permissions] = await Promise.all([
      prisma.role.findMany({
        orderBy: { name: 'asc' },
        include: {
          permissions: { include: { permission: true } },
          _count: { select: { users: true } },
        },
      }),
      prisma.permission.findMany({ orderBy: [{ module: 'asc' }, { key: 'asc' }] }),
    ]);
    res.json({
      success: true,
      data: {
        roles: roles.map((r) => ({
          id: r.id,
          key: r.key,
          name: r.name,
          description: r.description,
          isSystem: r.isSystem,
          isActive: r.isActive,
          userCount: r._count.users,
          permissions: r.permissions.map((p) => p.permission.key),
        })),
        permissions,
      },
    });
  })
);

adminRouter.post(
  '/roles',
  requirePermission('admin.roles'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      key: z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/),
      name: z.string().trim().min(2).max(80),
      description: z.string().max(250).default(''),
      permissions: z.array(z.string()).default([]),
    });
    const parsed = schema.parse(req.body);
    const permRecords = await prisma.permission.findMany({ where: { key: { in: parsed.permissions } } });

    const role = await prisma.role.create({
      data: {
        key: parsed.key,
        name: parsed.name,
        description: parsed.description,
        isSystem: false,
        permissions: { create: permRecords.map((p) => ({ permissionId: p.id })) },
      },
    });

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'ROLE_CREATED',
      entityType: 'Role',
      entityId: role.id,
      after: parsed,
    });
    res.status(201).json({ success: true, data: role });
  })
);

adminRouter.put(
  '/roles/:id/permissions',
  requirePermission('admin.roles'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(80).optional(),
      description: z.string().max(250).optional(),
      permissions: z.array(z.string()),
    });
    const parsed = schema.parse(req.body);
    const role = await prisma.role.findUnique({ where: { id: req.params.id } });
    if (!role) throw new AppError(404, 'Role not found.', 'NOT_FOUND');

    const permRecords = await prisma.permission.findMany({ where: { key: { in: parsed.permissions } } });
    // Prevent locking Super Admin out of critical admin permissions
    const requiredSuperAdmin = role.key === 'SUPER_ADMIN'
      ? await prisma.permission.findMany({ where: { key: { in: ['admin.roles', 'admin.config', 'admin.all_branches'] } } })
      : [];
    const finalPermIds = new Set([...permRecords.map((p) => p.id), ...requiredSuperAdmin.map((p) => p.id)]);

    await prisma.$transaction([
      prisma.rolePermission.deleteMany({ where: { roleId: role.id } }),
      prisma.rolePermission.createMany({
        data: Array.from(finalPermIds).map((pid) => ({ roleId: role.id, permissionId: pid })),
      }),
      ...(parsed.name || parsed.description !== undefined
        ? [prisma.role.update({ where: { id: role.id }, data: { name: parsed.name, description: parsed.description } })]
        : []),
    ]);

    await recordAudit({
      req,
      userId: req.auth!.userId,
      action: 'ROLE_PERMISSIONS_UPDATED',
      entityType: 'Role',
      entityId: role.id,
      after: { permissions: parsed.permissions },
    });
    res.json({ success: true, data: { updated: true } });
  })
);

// ---- Branches & Counters ----
adminRouter.get(
  '/branches',
  requirePermission('branches.view'),
  asyncHandler(async (req, res) => {
    const hasAll = req.auth!.roleKey === 'SUPER_ADMIN' || req.auth!.permissions.has('admin.all_branches');
    const tenantScope = req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {};
    const branches = await prisma.branch.findMany({
      where: hasAll ? tenantScope : { ...tenantScope, id: req.auth!.branchId ?? '' },
      orderBy: { name: 'asc' },
      include: { counters: { orderBy: { code: 'asc' } }, _count: { select: { users: true } } },
    });
    res.json({ success: true, data: branches });
  })
);

const BranchSchema = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  address: z.string().max(300).default(''),
  city: z.string().max(80).default(''),
  state: z.string().max(80).default('Tamil Nadu'),
  stateCode: z.string().trim().min(2).max(4).default('33'),
  pincode: z.string().max(12).default(''),
  phone: z.string().max(30).default(''),
  email: z.string().max(150).default(''),
  gstin: z.string().max(20).default(''),
  isActive: z.boolean().default(true),
});

adminRouter.post(
  '/branches',
  requirePermission('branches.manage'),
  requireFeature('multi_branch'),
  asyncHandler(async (req, res) => {
    const data = BranchSchema.parse(req.body);
    if (req.auth!.tenantId) {
      const ent = await getTenantEntitlements(req.auth!.tenantId);
      if (ent.limits.maxBranches !== -1 && ent.usage.branches >= ent.limits.maxBranches) {
        throw new AppError(402, `Branch limit reached (${ent.limits.maxBranches}) for your ${ent.effectivePlanName} plan. Upgrade to add more branches.`, 'PLAN_LIMIT_REACHED');
      }
    }
    const branch = await prisma.branch.create({ data: { ...data, tenantId: req.auth!.tenantId, code: data.code.toUpperCase() } });
    await recordAudit({ req, tenantId: req.auth!.tenantId, userId: req.auth!.userId, action: 'BRANCH_CREATED', entityType: 'Branch', entityId: branch.id, after: branch });
    res.status(201).json({ success: true, data: branch });
  })
);

adminRouter.put(
  '/branches/:id',
  requirePermission('branches.manage'),
  asyncHandler(async (req, res) => {
    const data = BranchSchema.partial().parse(req.body);
    const targetBranch = await prisma.branch.findFirst({
      where: { id: req.params.id, ...(req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {}) },
    });
    if (!targetBranch) throw new AppError(404, 'Branch not found.', 'NOT_FOUND');
    const branch = await prisma.branch.update({
      where: { id: targetBranch.id },
      data: { ...data, ...(data.code ? { code: data.code.toUpperCase() } : {}) },
    });
    await recordAudit({ req, userId: req.auth!.userId, action: 'BRANCH_UPDATED', entityType: 'Branch', entityId: branch.id, after: data });
    res.json({ success: true, data: branch });
  })
);

adminRouter.post(
  '/branches/:branchId/counters',
  requirePermission('branches.manage'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      code: z.string().trim().min(1).max(20),
      name: z.string().trim().min(2).max(80),
      printerWidth: z.union([z.literal(58), z.literal(80)]).default(80),
    });
    const parsed = schema.parse(req.body);
    const targetBranch = await prisma.branch.findFirst({
      where: { id: req.params.branchId, ...(req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {}) },
    });
    if (!targetBranch) throw new AppError(404, 'Branch not found.', 'NOT_FOUND');
    const counter = await prisma.counter.create({
      data: { branchId: targetBranch.id, code: parsed.code.toUpperCase(), name: parsed.name, printerWidth: parsed.printerWidth },
    });
    res.status(201).json({ success: true, data: counter });
  })
);

// ---- Employees / Users ----
adminRouter.get(
  '/users',
  requirePermission('users.view'),
  asyncHandler(async (req, res) => {
    const hasAll = req.auth!.roleKey === 'SUPER_ADMIN' || req.auth!.permissions.has('admin.all_branches');
    const tenantFilter = req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {};
    const users = await prisma.user.findMany({
      where: hasAll ? tenantFilter : { ...tenantFilter, branchId: req.auth!.branchId ?? '' },
      orderBy: { name: 'asc' },
      include: {
        role: { select: { id: true, key: true, name: true } },
        branch: { select: { id: true, code: true, name: true } },
      },
    });
    res.json({ success: true, data: users });
  })
);

const UserSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(2).max(120),
  employeeCode: z.string().trim().max(30).optional().nullable(),
  phone: z.string().trim().max(25).optional().nullable(),
  roleId: z.string().min(1),
  branchId: z.string().optional().nullable(),
  preferredLocale: z.enum(['en', 'ta']).default('en'),
  isActive: z.boolean().default(true),
});

adminRouter.post(
  '/users',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    const data = UserSchema.parse(req.body);
    if (req.auth!.tenantId) {
      const ent = await getTenantEntitlements(req.auth!.tenantId);
      if (ent.limits.maxUsers !== -1 && ent.usage.users >= ent.limits.maxUsers) {
        throw new AppError(402, `User limit reached (${ent.limits.maxUsers}) for your ${ent.effectivePlanName} plan. Upgrade to invite more staff.`, 'PLAN_LIMIT_REACHED');
      }
    }
    const role = await prisma.role.findUnique({ where: { id: data.roleId } });
    if (!role) throw new AppError(400, 'Invalid role selected.', 'INVALID_ROLE');
    if (role.key === 'SUPER_ADMIN' && req.auth!.roleKey !== 'SUPER_ADMIN') {
      throw new AppError(403, 'Only Super Admin can assign the Super Admin role.', 'FORBIDDEN');
    }

    const user = await prisma.user.create({
      data: {
        ...data,
        tenantId: req.auth!.tenantId,
        email: data.email.toLowerCase(),
        branchId: req.auth!.roleKey === 'SUPER_ADMIN' ? (data.branchId || null) : req.auth!.branchId,
      },
      include: { role: { select: { key: true, name: true } }, branch: { select: { code: true, name: true } } },
    });
    await recordAudit({ req, tenantId: req.auth!.tenantId, userId: req.auth!.userId, action: 'USER_CREATED', entityType: 'User', entityId: user.id, after: { email: user.email, role: role.key } });
    res.status(201).json({ success: true, data: user });
  })
);

adminRouter.put(
  '/users/:id',
  requirePermission('users.manage'),
  asyncHandler(async (req, res) => {
    const data = UserSchema.partial().parse(req.body);
    const target = await prisma.user.findFirst({
      where: { id: req.params.id, ...(req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {}) },
      include: { role: true },
    });
    if (!target) throw new AppError(404, 'User not found.', 'NOT_FOUND');

    if (target.role.key === 'SUPER_ADMIN' && req.auth!.roleKey !== 'SUPER_ADMIN') {
      throw new AppError(403, 'Only Super Admin can modify a Super Admin account.', 'FORBIDDEN');
    }
    if (data.roleId) {
      const nextRole = await prisma.role.findUnique({ where: { id: data.roleId } });
      if (nextRole?.key === 'SUPER_ADMIN' && req.auth!.roleKey !== 'SUPER_ADMIN') {
        throw new AppError(403, 'Only Super Admin can assign the Super Admin role.', 'FORBIDDEN');
      }
    }

    const updated = await prisma.user.update({
      where: { id: target.id },
      data: {
        ...data,
        ...(data.email ? { email: data.email.toLowerCase() } : {}),
      },
      include: { role: { select: { key: true, name: true } }, branch: { select: { code: true, name: true } } },
    });

    // Revoke active sessions immediately if user is deactivated
    if (data.isActive === false) {
      await prisma.session.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await recordAudit({ req, userId: req.auth!.userId, action: 'USER_UPDATED', entityType: 'User', entityId: updated.id, after: data });
    res.json({ success: true, data: updated });
  })
);

// ---- Audit Logs ----
adminRouter.get(
  '/audit-logs',
  requirePermission('admin.audit'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 40);
    const entityType = typeof req.query.entityType === 'string' && req.query.entityType ? req.query.entityType : undefined;
    const action = typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined;
    const hasAll = req.auth!.roleKey === 'SUPER_ADMIN' || req.auth!.permissions.has('admin.all_branches');
    const isPlatformAdmin = req.auth!.roleKey === 'SUPER_ADMIN' && !req.auth!.tenantId;

    const where = {
      ...(isPlatformAdmin ? {} : req.auth!.tenantId ? { tenantId: req.auth!.tenantId } : {}),
      ...(hasAll ? {} : { branchId: req.auth!.branchId ?? '' }),
      ...(entityType ? { entityType } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: { select: { name: true, email: true } },
          branch: { select: { code: true, name: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    res.json({ success: true, data: { items, total, page, limit } });
  })
);
