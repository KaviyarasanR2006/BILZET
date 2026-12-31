import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requirePermission } from '../middleware/auth.js';
import { resolveBranchId } from '../lib/branch.js';
import { getActiveAppConfig } from '../lib/configService.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import { recordAudit } from '../lib/audit.js';

export const shopRouter = Router();
shopRouter.use(requireAuth);

if (!fs.existsSync(env.UPLOAD_ABS_DIR)) {
  fs.mkdirSync(env.UPLOAD_ABS_DIR, { recursive: true });
}

const ALLOWED_IMG = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const assetUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(env.UPLOAD_ABS_DIR)) fs.mkdirSync(env.UPLOAD_ABS_DIR, { recursive: true });
      cb(null, env.UPLOAD_ABS_DIR);
    },
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const asset = ['logo', 'signature', 'seal'].includes(req.params.asset) ? req.params.asset : 'asset';
      cb(null, `shop-${asset}-${crypto.randomUUID()}${ALLOWED_IMG.has(ext) ? ext : '.png'}`);
    },
  }),
  limits: { fileSize: env.MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype) || !ALLOWED_IMG.has(ext)) {
      cb(new AppError(400, 'Only PNG, JPG, or WebP images are permitted.', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

const ShopSettingsSchema = z.object({
  name: z.string().trim().min(2, 'Shop name is required.').max(120),
  address: z.string().max(300).default(''),
  city: z.string().max(80).default(''),
  state: z.string().max(80).default('Tamil Nadu'),
  stateCode: z.string().trim().min(2).max(4).default('33'),
  pincode: z.string().max(12).default(''),
  phone: z.string().max(30).default(''),
  email: z.string().max(150).default(''),
  gstin: z.string().max(20).default(''),
  invoicePrefix: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9]+$/, 'Prefix must be letters or numbers only.'),
  invoiceFooter: z.string().max(500).default(''),
  invoiceTerms: z.string().max(1500).default(''),
  invoiceTemplateStyle: z.enum(['CLASSIC', 'MODERN', 'COMPACT']).default('CLASSIC'),
  paymentInstructions: z.string().max(500).default(''),
  autoEmailInvoice: z.boolean().default(false),
  showBilzetBranding: z.boolean().optional(),
  headerTitle: z.string().max(80).default('TAX INVOICE'),
});

async function isTenantFreeLocked(tenantId?: string | null): Promise<boolean> {
  if (!tenantId) return false;
  const ent = await getTenantEntitlements(tenantId);
  return ent.effectivePlanCode === 'FREE';
}

// Accessible to Shop Admin (ADMIN / STORE_ADMIN) and SUPER_ADMIN — strictly isolated by branch!
shopRouter.get(
  '/settings',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const [branch, config] = await Promise.all([
      prisma.branch.findUnique({ where: { id: branchId } }),
      getActiveAppConfig(),
    ]);
    if (!branch) throw new AppError(404, 'Shop / branch not found.', 'NOT_FOUND');

    const settingsObj = (branch.settings && typeof branch.settings === 'object' ? branch.settings : {}) as Record<string, any>;
    const freeBrandingLocked = await isTenantFreeLocked(branch.tenantId);

    res.json({
      success: true,
      data: {
        branchId: branch.id,
        code: branch.code,
        name: branch.name,
        address: branch.address,
        city: branch.city,
        state: branch.state,
        stateCode: branch.stateCode,
        pincode: branch.pincode,
        phone: branch.phone,
        email: branch.email,
        gstin: branch.gstin,
        logoUrl: freeBrandingLocked ? '/bilzet-logo.jpg' : (branch.logoUrl || config.themeConfig.logoUrl || ''),
        customLogoUrl: branch.logoUrl || config.themeConfig.logoUrl || '',
        signatureUrl: branch.signatureUrl || config.themeConfig.signatureUrl || '',
        sealUrl: branch.sealUrl || config.themeConfig.sealUrl || '',
        invoicePrefix: branch.invoicePrefix || config.billingRules.invoicePrefix || 'INV',
        invoiceFooter: branch.invoiceFooter ?? config.billingRules.invoiceFooter ?? '',
        invoiceTerms: branch.invoiceTerms ?? config.billingRules.returnPolicy ?? '',
        invoiceTemplateStyle: (branch.invoiceTemplateStyle as 'CLASSIC' | 'MODERN' | 'COMPACT') || config.invoiceTemplate.templateStyle || 'CLASSIC',
        paymentInstructions: settingsObj.paymentInstructions ?? config.billingRules.paymentInstructions ?? '',
        autoEmailInvoice: settingsObj.autoEmailInvoice ?? Boolean(config.billingRules.autoEmailInvoice),
        headerTitle: settingsObj.headerTitle ?? config.invoiceTemplate.headerTitle ?? 'TAX INVOICE',
        isFreeBrandingLocked: freeBrandingLocked,
        showBilzetBranding: freeBrandingLocked ? true : Boolean(settingsObj.showBilzetBranding),
      },
    });
  })
);

shopRouter.put(
  '/settings',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const parsed = ShopSettingsSchema.parse(req.body);
    const branchId = resolveBranchId(req, typeof req.body?.branchId === 'string' ? req.body.branchId : undefined);
    const existing = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!existing) throw new AppError(404, 'Shop / branch not found.', 'NOT_FOUND');

    const prevSettings = (existing.settings && typeof existing.settings === 'object' ? existing.settings : {}) as Record<string, any>;
    const freeBrandingLocked = await isTenantFreeLocked(existing.tenantId);

    // Backend enforcement: Free plan cannot hide or disable mandatory BILZET invoice branding
    if (freeBrandingLocked && parsed.showBilzetBranding === false) {
      throw new AppError(
        402,
        'Free plan invoices must display the official BILZET branding. Upgrade to Silver or Gold (or activate your 30-day Premium trial) to customize or remove BILZET branding.',
        'BRANDING_LOCKED'
      );
    }

    const updated = await prisma.branch.update({
      where: { id: branchId },
      data: {
        name: parsed.name,
        address: parsed.address,
        city: parsed.city,
        state: parsed.state,
        stateCode: parsed.stateCode,
        pincode: parsed.pincode,
        phone: parsed.phone,
        email: parsed.email,
        gstin: parsed.gstin.toUpperCase(),
        invoicePrefix: parsed.invoicePrefix.toUpperCase(),
        invoiceFooter: parsed.invoiceFooter,
        invoiceTerms: parsed.invoiceTerms,
        invoiceTemplateStyle: parsed.invoiceTemplateStyle,
        settings: {
          ...prevSettings,
          paymentInstructions: parsed.paymentInstructions,
          autoEmailInvoice: parsed.autoEmailInvoice,
          headerTitle: parsed.headerTitle,
          showBilzetBranding: freeBrandingLocked ? true : (parsed.showBilzetBranding ?? Boolean(prevSettings.showBilzetBranding)),
        },
      },
    });

    await recordAudit({
      req,
      branchId,
      tenantId: existing.tenantId,
      userId: req.auth!.userId,
      action: 'SHOP_INVOICE_SETTINGS_UPDATED',
      entityType: 'Branch',
      entityId: branchId,
      after: parsed,
    });

    res.json({ success: true, data: updated });
  })
);

shopRouter.post(
  '/upload/:asset',
  requirePermission('shop.settings'),
  assetUpload.single('file'),
  asyncHandler(async (req, res) => {
    const asset = req.params.asset;
    if (!['logo', 'signature', 'seal'].includes(asset)) {
      throw new AppError(400, 'Asset must be logo, signature, or seal.', 'INVALID_ASSET');
    }
    if (!req.file) throw new AppError(400, 'Image file is required.', 'FILE_REQUIRED');

    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const branchCheck = await prisma.branch.findUnique({ where: { id: branchId }, select: { tenantId: true } });
    if (asset === 'logo' && (await isTenantFreeLocked(branchCheck?.tenantId))) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      throw new AppError(
        402,
        'Replacing the official BILZET invoice logo requires Silver, Gold, or an active 30-day Premium trial.',
        'BRANDING_LOCKED'
      );
    }
    const url = `/uploads/${req.file.filename}`;
    const field = asset === 'logo' ? 'logoUrl' : asset === 'signature' ? 'signatureUrl' : 'sealUrl';

    const updated = await prisma.branch.update({
      where: { id: branchId },
      data: { [field]: url },
    });

    // If logo uploaded by Super Admin, also sync active global AppConfig so sidebar/login immediately reflect it
    if (asset === 'logo' && req.auth!.roleKey === 'SUPER_ADMIN') {
      const cfg = await prisma.appConfig.findFirst({ where: { scope: 'GLOBAL', isActive: true } });
      if (cfg && cfg.themeConfig && typeof cfg.themeConfig === 'object') {
        await prisma.appConfig.update({
          where: { id: cfg.id },
          data: { themeConfig: { ...(cfg.themeConfig as Record<string, any>), logoUrl: url } },
        });
      }
    }

    await recordAudit({
      req,
      branchId,
      tenantId: updated.tenantId,
      userId: req.auth!.userId,
      action: `SHOP_${asset.toUpperCase()}_UPLOADED`,
      entityType: 'Branch',
      entityId: branchId,
      after: { [field]: url },
    });

    res.status(201).json({ success: true, data: { asset, url } });
  })
);

shopRouter.delete(
  '/upload/:asset',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const asset = req.params.asset;
    if (!['logo', 'signature', 'seal'].includes(asset)) {
      throw new AppError(400, 'Asset must be logo, signature, or seal.', 'INVALID_ASSET');
    }
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const branchCheck = await prisma.branch.findUnique({ where: { id: branchId }, select: { tenantId: true } });
    if (asset === 'logo' && (await isTenantFreeLocked(branchCheck?.tenantId))) {
      throw new AppError(
        402,
        'Removing BILZET invoice branding is not allowed on the Free plan. Upgrade to Silver or Gold to remove it.',
        'BRANDING_LOCKED'
      );
    }
    const field = asset === 'logo' ? 'logoUrl' : asset === 'signature' ? 'signatureUrl' : 'sealUrl';
    await prisma.branch.update({ where: { id: branchId }, data: { [field]: null } });
    res.json({ success: true, data: { asset, url: null } });
  })
);
