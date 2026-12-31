import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission } from '../middleware/auth.js';
import { resolveBranchId } from '../lib/branch.js';
import { getActiveAppConfig } from '../lib/configService.js';
import {
  buildWhatsAppShareUrl,
  getOrInitWhatsAppConfig,
  isWhatsAppApiConfigured,
  retryWhatsAppMessage,
  sendWhatsAppInvoiceMessage,
} from '../lib/whatsapp.js';
import { createSignedInvoiceToken, readStoredInvoicePdf, verifySignedInvoiceToken } from '../lib/storage.js';
import { recordAudit } from '../lib/audit.js';

export const whatsappRouter = Router();

// Short-lived HMAC-signed download route so Meta WhatsApp Cloud API can fetch the PDF securely
whatsappRouter.get(
  '/invoice-file/:token',
  asyncHandler(async (req, res) => {
    const invoiceId = verifySignedInvoiceToken(req.params.token);
    if (!invoiceId) throw new AppError(401, 'Download token invalid or expired.', 'TOKEN_INVALID');
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, select: { invoiceNumber: true, pdfStoragePath: true } });
    const buf = readStoredInvoicePdf(inv?.pdfStoragePath);
    if (!inv || !buf) throw new AppError(404, 'Invoice PDF not found.', 'NOT_FOUND');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${inv.invoiceNumber}.pdf"`);
    res.send(buf);
  })
);

whatsappRouter.use(requireAuth);

whatsappRouter.get(
  '/config',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const cfg = await getOrInitWhatsAppConfig(branchId, req.auth!.tenantId);
    res.json({
      success: true,
      data: {
        ...cfg,
        credentialsConfigured: isWhatsAppApiConfigured(),
        apiSendingEnabled: isWhatsAppApiConfigured() && cfg.isEnabled,
      },
    });
  })
);

whatsappRouter.put(
  '/config',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.body?.branchId === 'string' ? req.body.branchId : undefined);
    const parsed = z.object({
      isEnabled: z.boolean().default(false),
      autoSendInvoice: z.boolean().default(false),
      businessPhoneNumberId: z.string().max(80).default(''),
      invoiceTemplateName: z.string().trim().min(1).max(80).default('invoice_pdf_share'),
      invoiceMessageTemplate: z.string().trim().min(1).max(1000),
      countryCode: z.string().trim().min(1).max(5).regex(/^\d+$/).default('91'),
    }).parse(req.body);

    const cfg = await prisma.whatsAppConfig.upsert({
      where: { branchId },
      update: parsed,
      create: { branchId, tenantId: req.auth!.tenantId, ...parsed },
    });

    await recordAudit({
      req,
      branchId,
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      action: 'WHATSAPP_CONFIG_UPDATED',
      entityType: 'WhatsAppConfig',
      entityId: cfg.id,
      after: parsed,
    });

    res.json({
      success: true,
      data: {
        ...cfg,
        credentialsConfigured: isWhatsAppApiConfigured(),
        apiSendingEnabled: isWhatsAppApiConfigured() && cfg.isEnabled,
      },
    });
  })
);

whatsappRouter.post(
  '/send-invoice/:invoiceId',
  requirePermission('invoices.share'),
  requireFeature('whatsapp_automation'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.invoiceId },
      include: { customer: true, branch: true },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    const branchId = resolveBranchId(req, inv.branchId);
    const phone = (typeof req.body?.phone === 'string' && req.body.phone.trim()) || inv.customer?.phone || '';
    if (!phone) {
      throw new AppError(400, 'Please enter a customer mobile number for WhatsApp sharing.', 'PHONE_REQUIRED');
    }

    const appCfg = await getActiveAppConfig();
    const signedToken = inv.pdfStoragePath ? createSignedInvoiceToken(inv.id, 900) : null;
    const baseOrigin = `${req.protocol}://${req.get('host')}`;
    const pdfUrl = signedToken && !baseOrigin.includes('localhost') && !baseOrigin.includes('127.0.0.1')
      ? `${baseOrigin}/api/v1/whatsapp/invoice-file/${signedToken}`
      : undefined;
    const resSend = await sendWhatsAppInvoiceMessage({
      branchId,
      tenantId: req.auth!.tenantId,
      invoiceId: inv.id,
      recipientPhone: phone,
      businessName: inv.branch.name || appCfg.themeConfig.businessName,
      customerName: inv.customer?.name || 'Customer',
      invoiceNumber: inv.invoiceNumber,
      date: inv.createdAt.toLocaleDateString('en-IN'),
      grandTotal: `${appCfg.billingRules.currencySymbol}${Number(inv.grandTotal).toFixed(2)}`,
      paymentStatus: inv.paymentStatus,
      customerOptIn: inv.customer?.whatsappOptIn ?? true,
      pdfUrl,
      attachmentPath: inv.pdfStoragePath ?? null,
      sentById: req.auth!.userId,
    });

    res.json({ success: true, data: resSend });
  })
);

whatsappRouter.get(
  '/manual-link/:invoiceId',
  requirePermission('invoices.share'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.invoiceId },
      include: { customer: true, branch: true },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    const branchId = resolveBranchId(req, inv.branchId);
    const cfg = await getOrInitWhatsAppConfig(branchId, req.auth!.tenantId);
    const appCfg = await getActiveAppConfig();
    const phone = (typeof req.query.phone === 'string' && req.query.phone) || inv.customer?.phone || '';
    const msg = cfg.invoiceMessageTemplate
      .replace(/\{\{\s*businessName\s*\}\}/g, inv.branch.name || appCfg.themeConfig.businessName)
      .replace(/\{\{\s*customerName\s*\}\}/g, inv.customer?.name || 'Customer')
      .replace(/\{\{\s*invoiceNumber\s*\}\}/g, inv.invoiceNumber)
      .replace(/\{\{\s*date\s*\}\}/g, inv.createdAt.toLocaleDateString('en-IN'))
      .replace(/\{\{\s*grandTotal\s*\}\}/g, `${appCfg.billingRules.currencySymbol}${Number(inv.grandTotal).toFixed(2)}`)
      .replace(/\{\{\s*paymentStatus\s*\}\}/g, inv.paymentStatus);

    res.json({
      success: true,
      data: { url: buildWhatsAppShareUrl(phone, msg, cfg.countryCode || env.WHATSAPP_COUNTRY_CODE), message: msg },
    });
  })
);

whatsappRouter.get(
  '/logs',
  requirePermission('shop.settings'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const logs = await prisma.whatsAppMessageLog.findMany({
      where: { branchId },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    res.json({ success: true, data: logs });
  })
);

whatsappRouter.post(
  '/logs/:id/retry',
  requirePermission('shop.settings'),
  requireFeature('whatsapp_automation'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.body?.branchId === 'string' ? req.body.branchId : undefined);
    const result = await retryWhatsAppMessage(req.params.id, branchId);
    if (!result) throw new AppError(404, 'Message log not found.', 'NOT_FOUND');
    res.json({ success: true, data: result });
  })
);
