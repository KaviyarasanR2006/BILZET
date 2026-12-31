import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveBranchId, resolveOptionalBranchFilter } from '../lib/branch.js';
import { calculateBill, reconcilePayments } from '../lib/billing.js';
import { applyAtomicStockChange } from '../lib/inventory.js';
import { nextDocumentNumber } from '../lib/sequence.js';
import { getActiveAppConfig } from '../lib/configService.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import { sendWhatsAppInvoiceMessage } from '../lib/whatsapp.js';
import { saveInvoicePdfSecurely, readStoredInvoicePdf } from '../lib/storage.js';
import { recordAudit } from '../lib/audit.js';
import { generateInvoicePdf } from '../lib/invoicePdf.js';
import { buildInvoiceEmailHtml, sendEmail } from '../lib/email.js';
import { renderTemplate } from '../lib/crypto.js';

export const posRouter = Router();
posRouter.use(requireAuth, requireTenantDataAccess);

// ============================================================================
// COUNTER SESSIONS (Open / Close Cash Drawer)
// ============================================================================

posRouter.get(
  '/counters',
  requirePermission('pos.access'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const counters = await prisma.counter.findMany({
      where: { branchId, isActive: true },
      orderBy: { code: 'asc' },
      include: {
        sessions: {
          where: { status: 'OPEN' },
          include: { user: { select: { name: true } } },
          take: 1,
        },
      },
    });
    res.json({ success: true, data: counters });
  })
);

posRouter.post(
  '/counters/open',
  requirePermission('pos.counter.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      counterId: z.string().min(1),
      openingFloat: z.coerce.number().min(0).default(0),
      notes: z.string().max(300).optional(),
    }).parse(req.body);

    const counter = await prisma.counter.findUnique({ where: { id: parsed.counterId } });
    if (!counter) throw new AppError(404, 'Counter not found.', 'NOT_FOUND');
    const branchId = resolveBranchId(req, counter.branchId);

    const existing = await prisma.counterSession.findFirst({
      where: { counterId: counter.id, status: 'OPEN' },
    });
    if (existing) {
      throw new AppError(409, 'This counter already has an open session.', 'COUNTER_ALREADY_OPEN');
    }

    const session = await prisma.counterSession.create({
      data: {
        branchId,
        counterId: counter.id,
        userId: req.auth!.userId,
        openingFloat: parsed.openingFloat,
        notes: parsed.notes ?? null,
      },
    });
    res.status(201).json({ success: true, data: session });
  })
);

posRouter.post(
  '/counters/:sessionId/close',
  requirePermission('pos.counter.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      closingCashActual: z.coerce.number().min(0),
      notes: z.string().max(300).optional(),
    }).parse(req.body);

    const session = await prisma.counterSession.findUnique({
      where: { id: req.params.sessionId },
    });
    if (!session || session.status !== 'OPEN') {
      throw new AppError(404, 'Open counter session not found.', 'NOT_FOUND');
    }
    resolveBranchId(req, session.branchId);

    const cashPayments = await prisma.payment.aggregate({
      where: {
        invoice: { counterSessionId: session.id },
        method: 'CASH',
        status: 'SUCCESS',
      },
      _sum: { amount: true },
    });

    const cashRefunds = await prisma.returnRecord.aggregate({
      where: {
        branchId: session.branchId,
        counterId: session.counterId,
        refundMethod: 'CASH',
        status: 'COMPLETED',
        createdAt: { gte: session.openedAt },
      },
      _sum: { totalRefundAmount: true },
    });

    const expected = new Decimal(session.openingFloat)
      .add(cashPayments._sum.amount?.toString() ?? '0')
      .sub(cashRefunds._sum.totalRefundAmount?.toString() ?? '0')
      .toDecimalPlaces(2);
    const actual = new Decimal(parsed.closingCashActual).toDecimalPlaces(2);
    const variance = actual.sub(expected).toDecimalPlaces(2);

    const closed = await prisma.counterSession.update({
      where: { id: session.id },
      data: {
        status: 'CLOSED',
        closingCashExpected: expected.toFixed(2),
        closingCashActual: actual.toFixed(2),
        variance: variance.toFixed(2),
        notes: parsed.notes ?? session.notes,
        closedAt: new Date(),
      },
    });
    res.json({ success: true, data: closed });
  })
);

// ============================================================================
// HOLD & RESUME BILLS
// ============================================================================

posRouter.get(
  '/held-bills',
  requirePermission('pos.hold'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const held = await prisma.heldBill.findMany({
      where: { branchId },
      orderBy: { createdAt: 'desc' },
      include: { customer: { select: { id: true, name: true, phone: true } }, user: { select: { name: true } } },
    });
    res.json({ success: true, data: held });
  })
);

posRouter.post(
  '/held-bills',
  requirePermission('pos.hold'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      branchId: z.string().optional(),
      counterId: z.string().optional().nullable(),
      customerId: z.string().optional().nullable(),
      saleType: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'),
      itemsJson: z.array(z.any()).min(1),
      billDiscountType: z.enum(['NONE', 'PERCENT', 'FLAT']).default('NONE'),
      billDiscountValue: z.coerce.number().min(0).default(0),
      isInterState: z.boolean().default(false),
      notes: z.string().max(300).default(''),
    }).parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const count = await prisma.heldBill.count({ where: { branchId } });
    const holdCode = `HOLD-${String(count + 1).padStart(3, '0')}`;

    const held = await prisma.heldBill.create({
      data: {
        branchId,
        counterId: parsed.counterId || null,
        userId: req.auth!.userId,
        holdCode,
        customerId: parsed.customerId || null,
        saleType: parsed.saleType,
        itemsJson: parsed.itemsJson,
        billDiscountType: parsed.billDiscountType,
        billDiscountValue: parsed.billDiscountValue,
        isInterState: parsed.isInterState,
        notes: parsed.notes,
        expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
      },
    });
    res.status(201).json({ success: true, data: held });
  })
);

posRouter.delete(
  '/held-bills/:id',
  requirePermission('pos.hold'),
  asyncHandler(async (req, res) => {
    const held = await prisma.heldBill.findUnique({ where: { id: req.params.id } });
    if (!held) throw new AppError(404, 'Held bill not found.', 'NOT_FOUND');
    resolveBranchId(req, held.branchId);
    await prisma.heldBill.delete({ where: { id: held.id } });
    res.json({ success: true, data: { deleted: true } });
  })
);

// ============================================================================
// ATOMIC, IDEMPOTENT POS CHECKOUT
// ============================================================================

const CheckoutSchema = z.object({
  idempotencyKey: z.string().trim().min(8).max(120),
  branchId: z.string().optional(),
  counterId: z.string().optional().nullable(),
  counterSessionId: z.string().optional().nullable(),
  customerId: z.string().optional().nullable(),
  heldBillId: z.string().optional().nullable(),
  saleType: z.enum(['RETAIL', 'WHOLESALE']).default('RETAIL'),
  isInterState: z.boolean().default(false),
  taxInclusive: z.boolean().optional(),
  billDiscountType: z.enum(['NONE', 'PERCENT', 'FLAT']).default('NONE'),
  billDiscountValue: z.coerce.number().min(0).default(0),
  loyaltyPointsToRedeem: z.coerce.number().int().min(0).default(0),
  description: z.string().max(1000).optional().default(''),
  notes: z.string().max(600).default(''),
  termsAndConditions: z.string().max(1500).optional().default(''),
  footerMessage: z.string().max(500).optional().default(''),
  paymentInstructions: z.string().max(600).optional().default(''),
  sendEmailInvoice: z.boolean().optional(),
  items: z.array(
    z.object({
      productId: z.string().min(1),
      variantId: z.string().optional().nullable(),
      batchId: z.string().optional().nullable(),
      quantity: z.coerce.number().positive().max(100000),
      overrideUnitPrice: z.coerce.number().min(0).optional(),
      discountType: z.enum(['NONE', 'PERCENT', 'FLAT']).default('NONE'),
      discountValue: z.coerce.number().min(0).default(0),
    })
  ).min(1),
  payments: z.array(
    z.object({
      method: z.string().trim().min(1).max(30),
      amount: z.coerce.number().positive(),
      referenceNo: z.string().max(100).default(''),
    })
  ).min(1),
});

posRouter.post(
  '/checkout',
  requirePermission('pos.bill'),
  asyncHandler(async (req, res) => {
    const parsed = CheckoutSchema.parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);

    // 1. Idempotency replay check — prevents duplicate bills & repeated stock deductions!
    const existingInvoice = await prisma.invoice.findUnique({
      where: { idempotencyKey: parsed.idempotencyKey },
      include: {
        items: true,
        payments: true,
        branch: true,
        cashier: { select: { name: true, email: true } },
        customer: true,
      },
    });
    if (existingInvoice) {
      res.json({ success: true, data: { invoice: existingInvoice, idempotentReplay: true } });
      return;
    }

    const config = await getActiveAppConfig();
    const rules = config.billingRules;

    if (parsed.saleType === 'WHOLESALE' && !req.auth!.permissions.has('pos.wholesale') && req.auth!.roleKey !== 'SUPER_ADMIN') {
      throw new AppError(403, 'You do not have permission for wholesale billing.', 'FORBIDDEN');
    }

    // Discount authorization check
    const isManagerOrAbove = ['SUPER_ADMIN', 'STORE_ADMIN', 'MANAGER'].includes(req.auth!.roleKey);
    const hasAnyDisc =
      (parsed.billDiscountType !== 'NONE' && parsed.billDiscountValue > 0) ||
      parsed.items.some((i) => i.discountType !== 'NONE' && i.discountValue > 0);
    if (hasAnyDisc && !req.auth!.permissions.has('pos.discount') && req.auth!.roleKey !== 'SUPER_ADMIN') {
      throw new AppError(403, 'You do not have permission to apply discounts.', 'DISCOUNT_FORBIDDEN');
    }
    if (!isManagerOrAbove && parsed.billDiscountType === 'PERCENT' && parsed.billDiscountValue > rules.maxCashierDiscountPct) {
      throw new AppError(403, `Discount exceeds cashier limit (${rules.maxCashierDiscountPct}%).`, 'DISCOUNT_LIMIT_EXCEEDED');
    }

    if (rules.requireCounterSession && !parsed.counterSessionId) {
      throw new AppError(400, 'Please open a counter session before billing.', 'COUNTER_SESSION_REQUIRED');
    }

    const allowedMethods = new Map(rules.paymentMethods.filter((m) => m.enabled).map((m) => [m.code, m]));
    for (const p of parsed.payments) {
      if (!allowedMethods.has(p.method)) {
        throw new AppError(400, `Payment method "${p.method}" is not enabled.`, 'INVALID_PAYMENT_METHOD');
      }
    }

    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch || !branch.isActive) throw new AppError(404, 'Branch not found.', 'NOT_FOUND');

    // Enforce monthly invoice limit per subscription plan
    if (req.auth!.tenantId) {
      const ent = await getTenantEntitlements(req.auth!.tenantId);
      if (ent.limits.maxInvoicesPerMonth !== -1 && ent.usage.invoicesThisMonth >= ent.limits.maxInvoicesPerMonth) {
        throw new AppError(
          402,
          `Monthly invoice limit reached (${ent.limits.maxInvoicesPerMonth}) for your ${ent.effectivePlanName} plan. Upgrade to Silver or Gold for higher limits.`,
          'PLAN_LIMIT_REACHED'
        );
      }
    }

    const branchSettings = (branch.settings && typeof branch.settings === 'object' ? branch.settings : {}) as Record<string, any>;
    const effectivePrefix = branch.invoicePrefix || rules.invoicePrefix;
    const taxInclusive = parsed.taxInclusive ?? rules.taxInclusiveDefault;

    const invoice = await prisma.$transaction(async (tx) => {
      // Load authoritative catalog records inside tx (scoped to tenant!)
      const productIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, tenantId: req.auth!.tenantId!, isActive: true },
        include: { unit: true, variants: true },
      });
      const productMap = new Map(products.map((p) => [p.id, p]));
      const canEditPrice = req.auth!.permissions.has('pos.edit_price') || ['ADMIN', 'STORE_ADMIN', 'MANAGER'].includes(req.auth!.roleKey);

      const lineInputs = parsed.items.map((reqItem) => {
        const product = productMap.get(reqItem.productId);
        if (!product) throw new AppError(404, `Product ${reqItem.productId} not found or archived.`, 'PRODUCT_NOT_FOUND');

        let variant = null;
        if (reqItem.variantId) {
          variant = product.variants.find((v) => v.id === reqItem.variantId && v.isActive) ?? null;
          if (!variant) throw new AppError(404, `Variant not found for ${product.name}.`, 'VARIANT_NOT_FOUND');
        }

        const defaultPrice = parsed.saleType === 'WHOLESALE'
          ? (variant ? (Number(variant.wholesalePrice) > 0 ? variant.wholesalePrice : variant.sellingPrice) : (Number(product.wholesalePrice) > 0 ? product.wholesalePrice : product.sellingPrice))
          : (variant ? variant.sellingPrice : product.sellingPrice);
        const price = typeof reqItem.overrideUnitPrice === 'number' && canEditPrice ? reqItem.overrideUnitPrice : defaultPrice;
        const cost = variant ? variant.purchasePrice : product.purchasePrice;
        const mrp = variant ? variant.mrp : product.mrp;

        // Enforce integer quantity for non-decimal units
        if (!product.unit.allowDecimalQty && !Number.isInteger(reqItem.quantity)) {
          throw new AppError(400, `${product.name} (${product.unit.code}) requires whole-number quantities.`, 'INVALID_DECIMAL_QTY');
        }

        return {
          productId: product.id,
          variantId: variant?.id ?? null,
          batchId: reqItem.batchId ?? null,
          productName: variant ? `${product.name} - ${variant.name}` : product.name,
          sku: variant ? variant.sku : product.sku,
          hsnCode: product.hsnCode,
          unitCode: product.unit.code,
          quantity: reqItem.quantity,
          unitPrice: price.toString(),
          unitCost: cost.toString(),
          mrp: mrp.toString(),
          gstRate: product.gstRate.toString(),
          discountType: reqItem.discountType,
          discountValue: reqItem.discountValue,
        };
      });

      // Validate customer & loyalty redemption
      let customer = null;
      let loyaltyDiscount = new Decimal(0);
      if (parsed.customerId) {
        customer = await tx.customer.findUnique({ where: { id: parsed.customerId } });
        if (!customer || !customer.isActive) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
        if (parsed.loyaltyPointsToRedeem > 0) {
          if (parsed.loyaltyPointsToRedeem > customer.loyaltyPoints) {
            throw new AppError(400, `Insufficient loyalty points. Available: ${customer.loyaltyPoints}`, 'INSUFFICIENT_LOYALTY');
          }
          loyaltyDiscount = new Decimal(parsed.loyaltyPointsToRedeem).mul(rules.loyaltyPointValue);
        }
      } else if (parsed.loyaltyPointsToRedeem > 0) {
        throw new AppError(400, 'Select a customer to redeem loyalty points.', 'CUSTOMER_REQUIRED');
      }

      const calc = calculateBill({
        items: lineInputs,
        taxInclusive,
        isInterState: rules.enableInterStateGst ? parsed.isInterState : false,
        billDiscountType: parsed.billDiscountType,
        billDiscountValue: parsed.billDiscountValue,
        loyaltyDiscount: loyaltyDiscount.toFixed(2),
        roundingMode: rules.roundingMode,
      });

      // Check cashier percent-equivalent limit for flat discounts
      if (!isManagerOrAbove && parsed.billDiscountType === 'FLAT' && new Decimal(calc.subtotal).gt(0)) {
        const effPct = new Decimal(calc.billDiscountAmount).mul(100).div(calc.subtotal);
        if (effPct.gt(rules.maxCashierDiscountPct)) {
          throw new AppError(403, `Flat discount exceeds cashier limit (${rules.maxCashierDiscountPct}%).`, 'DISCOUNT_LIMIT_EXCEEDED');
        }
      }

      let recon;
      try {
        recon = reconcilePayments(
          calc.grandTotal,
          parsed.payments.map((p) => ({
            method: p.method,
            amount: p.amount,
            isCredit: allowedMethods.get(p.method)?.isCredit,
          }))
        );
      } catch (e: any) {
        throw new AppError(400, e.message, 'PAYMENT_ERROR');
      }

      // Store credit / credit due checks
      const storeCreditUsed = parsed.payments
        .filter((p) => p.method === 'STORE_CREDIT')
        .reduce((acc, p) => acc.add(p.amount), new Decimal(0));

      if ((storeCreditUsed.gt(0) || new Decimal(recon.creditAmount).gt(0)) && !customer) {
        throw new AppError(400, 'Please select a registered customer for store credit or credit billing.', 'CUSTOMER_REQUIRED');
      }
      if (storeCreditUsed.gt(0) && customer && storeCreditUsed.gt(new Decimal(customer.storeCredit.toString()))) {
        throw new AppError(400, `Insufficient store credit. Available: ${customer.storeCredit}`, 'INSUFFICIENT_STORE_CREDIT');
      }

      // Generate unique sequential invoice number inside transaction
      const invoiceNumber = await nextDocumentNumber(tx, branchId, branch.code, effectivePrefix);

      // Sort items by productId+variantId to guarantee consistent lock order and prevent deadlocks
      const sortedForStock = [...calc.items].sort((a, b) =>
        `${a.productId}::${a.variantId ?? ''}`.localeCompare(`${b.productId}::${b.variantId ?? ''}`)
      );

      for (const line of sortedForStock) {
        await applyAtomicStockChange({
          tx,
          branchId,
          productId: line.productId,
          variantId: line.variantId,
          batchId: line.batchId,
          qtyDelta: new Decimal(line.quantity).neg().toFixed(3),
          type: 'SALE',
          unitCost: line.unitCost,
          referenceType: 'INVOICE',
          referenceId: invoiceNumber,
          reason: `POS sale ${invoiceNumber}`,
          performedById: req.auth!.userId,
          allowNegative: rules.allowNegativeStock,
        });
      }

      const loyaltyEarned = customer && rules.loyaltyEarnPer100 > 0
        ? Math.floor((Number(calc.grandTotal) / 100) * rules.loyaltyEarnPer100)
        : 0;

      const created = await tx.invoice.create({
        data: {
          invoiceNumber,
          idempotencyKey: parsed.idempotencyKey,
          branchId,
          counterId: parsed.counterId || null,
          counterSessionId: parsed.counterSessionId || null,
          cashierId: req.auth!.userId,
          customerId: customer?.id ?? null,
          saleType: parsed.saleType,
          status: 'COMPLETED',
          paymentStatus: recon.paymentStatus,
          isInterState: rules.enableInterStateGst ? parsed.isInterState : false,
          taxInclusive,
          subtotal: calc.subtotal,
          itemDiscountTotal: calc.itemDiscountTotal,
          billDiscountType: parsed.billDiscountType,
          billDiscountValue: parsed.billDiscountValue,
          billDiscountAmount: calc.billDiscountAmount,
          taxableAmount: calc.taxableAmount,
          cgstAmount: calc.cgstAmount,
          sgstAmount: calc.sgstAmount,
          igstAmount: calc.igstAmount,
          taxTotal: calc.taxTotal,
          loyaltyEarned,
          loyaltyRedeemed: parsed.loyaltyPointsToRedeem,
          loyaltyDiscount: calc.loyaltyDiscount,
          roundingAdjustment: calc.roundingAdjustment,
          grandTotal: calc.grandTotal,
          amountReceived: recon.totalPaid,
          balanceReturned: recon.changeDue,
          estimatedCost: calc.estimatedCost,
          estimatedProfit: calc.estimatedProfit,
          description: parsed.description,
          notes: parsed.notes,
          termsAndConditions: parsed.termsAndConditions,
          footerMessage: parsed.footerMessage,
          paymentInstructions: parsed.paymentInstructions,
          items: {
            create: calc.items.map((ci) => ({
              productId: ci.productId,
              variantId: ci.variantId,
              batchId: ci.batchId,
              productName: ci.productName,
              sku: ci.sku,
              hsnCode: ci.hsnCode,
              unitCode: ci.unitCode,
              quantity: ci.quantity,
              unitPrice: ci.unitPrice,
              unitCost: ci.unitCost,
              mrp: ci.mrp,
              discountType: ci.discountType,
              discountValue: ci.discountValue,
              discountAmount: ci.discountAmount,
              taxableAmount: ci.taxableAmount,
              gstRate: ci.gstRate,
              cgstRate: ci.cgstRate,
              sgstRate: ci.sgstRate,
              igstRate: ci.igstRate,
              cgstAmount: ci.cgstAmount,
              sgstAmount: ci.sgstAmount,
              igstAmount: ci.igstAmount,
              taxAmount: ci.taxAmount,
              lineTotal: ci.lineTotal,
            })),
          },
          payments: {
            create: parsed.payments.map((p) => ({
              branchId,
              method: p.method,
              amount: new Decimal(p.amount).toFixed(2),
              referenceNo: p.referenceNo,
              status: 'SUCCESS',
            })),
          },
        },
        include: {
          items: true,
          payments: true,
          branch: true,
          cashier: { select: { name: true, email: true } },
          customer: true,
        },
      });

      if (customer) {
        await tx.customer.update({
          where: { id: customer.id },
          data: {
            loyaltyPoints: { increment: loyaltyEarned - parsed.loyaltyPointsToRedeem },
            ...(storeCreditUsed.gt(0) ? { storeCredit: { decrement: storeCreditUsed.toFixed(2) } } : {}),
            ...(new Decimal(recon.creditAmount).gt(0) ? { outstandingBalance: { increment: recon.creditAmount } } : {}),
          },
        });
      }

      if (parsed.heldBillId) {
        await tx.heldBill.deleteMany({ where: { id: parsed.heldBillId, branchId } });
      }

      return created;
    });

    await recordAudit({
      req,
      branchId,
      userId: req.auth!.userId,
      action: 'INVOICE_CREATED',
      entityType: 'Invoice',
      entityId: invoice.id,
      after: { invoiceNumber: invoice.invoiceNumber, grandTotal: invoice.grandTotal.toString() },
    });

    // Securely generate and persist invoice PDF outside public /uploads
    try {
      const forceBilzet = await shouldForceBilzetBranding(invoice.branch?.tenantId);
      const pdfBuf = await generateInvoicePdf(serializeInvoice(invoice), config, 'A4', { forceBilzetBranding: forceBilzet });
      const storedPath = saveInvoicePdfSecurely(invoice.id, invoice.invoiceNumber, pdfBuf);
      await prisma.invoice.update({ where: { id: invoice.id }, data: { pdfStoragePath: storedPath } });
      (invoice as any).pdfStoragePath = storedPath;
    } catch {
      // Non-blocking: invoice DB record is already committed atomically
    }

    // Automatic Email Invoice Delivery when enabled and customer has an email
    const shouldAutoEmail = Boolean(parsed.sendEmailInvoice ?? branchSettings.autoEmailInvoice ?? rules.autoEmailInvoice);
    let emailDelivery: { status: string; recipient?: string; mode?: string } | null = null;
    if (shouldAutoEmail && invoice.customer?.email) {
      const dispatch = await dispatchInvoiceEmail({
        inv: invoice,
        recipient: invoice.customer.email,
        config,
        sentById: req.auth!.userId,
      });
      emailDelivery = { status: dispatch.status, recipient: invoice.customer.email, mode: dispatch.mode };
    }

    // Automatic WhatsApp Invoice Sharing (if shop enabled auto-send & customer has phone; safely logs DISABLED if no API keys)
    if (invoice.customer?.phone) {
      try {
        const waCfg = await prisma.whatsAppConfig.findUnique({ where: { branchId } });
        if (waCfg?.isEnabled && waCfg.autoSendInvoice) {
          await sendWhatsAppInvoiceMessage({
            branchId,
            tenantId: req.auth!.tenantId,
            invoiceId: invoice.id,
            recipientPhone: invoice.customer.phone,
            businessName: invoice.branch.name || config.themeConfig.businessName,
            customerName: invoice.customer.name || 'Customer',
            invoiceNumber: invoice.invoiceNumber,
            date: new Date(invoice.createdAt).toLocaleDateString('en-IN'),
            grandTotal: `${config.billingRules.currencySymbol}${Number(invoice.grandTotal).toFixed(2)}`,
            paymentStatus: invoice.paymentStatus,
            sentById: req.auth!.userId,
          });
        }
      } catch {
        // Non-blocking: never fail checkout because of optional WhatsApp sharing
      }
    }

    res.status(201).json({
      success: true,
      data: {
        invoice: {
          ...invoice,
          emailStatus: emailDelivery?.status ?? invoice.emailStatus,
        },
        idempotentReplay: false,
        emailDelivery,
      },
    });
  })
);

async function shouldForceBilzetBranding(tenantId?: string | null): Promise<boolean> {
  if (!tenantId) return false;
  try {
    const ent = await getTenantEntitlements(tenantId);
    return ent.effectivePlanCode === 'FREE';
  } catch {
    return false;
  }
}

async function dispatchInvoiceEmail(params: {
  inv: any;
  recipient: string;
  config: Awaited<ReturnType<typeof getActiveAppConfig>>;
  sentById: string;
}) {
  const { inv, recipient, config, sentById } = params;
  const serialized = serializeInvoice(inv);
  const forceBilzetBranding = await shouldForceBilzetBranding(inv.branch?.tenantId);
  const pdfBuffer = await generateInvoicePdf(serialized, config, 'A4', { forceBilzetBranding });

  const vars = {
    businessName: config.themeConfig.businessName,
    customerName: inv.customer?.name || 'Customer',
    invoiceNumber: inv.invoiceNumber,
    grandTotal: `${config.billingRules.currencySymbol}${Number(inv.grandTotal).toFixed(2)}`,
    date: new Date(inv.createdAt).toLocaleDateString('en-IN'),
    paymentStatus: inv.paymentStatus,
  };
  const subject = renderTemplate(config.notificationTemplates.invoiceEmailSubject, vars);
  const text = renderTemplate(config.notificationTemplates.invoiceEmailBody, vars);
  const html = buildInvoiceEmailHtml({
    businessName: vars.businessName,
    customerName: vars.customerName,
    invoiceNumber: vars.invoiceNumber,
    date: vars.date,
    grandTotal: vars.grandTotal,
    paymentStatus: vars.paymentStatus,
    bodyText: text,
    paymentInstructions: inv.paymentInstructions || config.billingRules.paymentInstructions,
  });

  const delivery = await sendEmail({
    to: recipient,
    subject,
    text,
    html,
    attachments: [{ filename: `${inv.invoiceNumber}.pdf`, content: pdfBuffer, contentType: 'application/pdf' }],
  });

  const status = delivery.delivered ? 'SENT' : delivery.mode === 'unconfigured' ? 'SMTP_UNCONFIGURED' : 'FAILED';
  await prisma.$transaction([
    prisma.invoiceEmailLog.create({
      data: {
        invoiceId: inv.id,
        recipient,
        channel: 'EMAIL',
        status: delivery.delivered ? `SENT_${delivery.mode.toUpperCase()}` : status,
        errorMessage: delivery.error ?? null,
        sentById,
      },
    }),
    prisma.invoice.update({
      where: { id: inv.id },
      data: {
        emailStatus: status,
        emailError: delivery.error ?? null,
        emailedAt: delivery.delivered ? new Date() : undefined,
      },
    }),
  ]);

  return { ...delivery, status };
}

// ============================================================================
// INVOICES: LIST, DETAIL, REPRINT, PDF, EMAIL, WHATSAPP
// ============================================================================

function serializeInvoice(inv: any) {
  return {
    ...inv,
    subtotal: Number(inv.subtotal),
    itemDiscountTotal: Number(inv.itemDiscountTotal),
    billDiscountValue: Number(inv.billDiscountValue),
    billDiscountAmount: Number(inv.billDiscountAmount),
    taxableAmount: Number(inv.taxableAmount),
    cgstAmount: Number(inv.cgstAmount),
    sgstAmount: Number(inv.sgstAmount),
    igstAmount: Number(inv.igstAmount),
    taxTotal: Number(inv.taxTotal),
    loyaltyDiscount: Number(inv.loyaltyDiscount),
    roundingAdjustment: Number(inv.roundingAdjustment),
    grandTotal: Number(inv.grandTotal),
    amountReceived: Number(inv.amountReceived),
    balanceReturned: Number(inv.balanceReturned),
    estimatedCost: Number(inv.estimatedCost),
    estimatedProfit: Number(inv.estimatedProfit),
    items: inv.items?.map((i: any) => ({
      ...i,
      quantity: Number(i.quantity),
      returnedQty: Number(i.returnedQty),
      unitPrice: Number(i.unitPrice),
      unitCost: Number(i.unitCost),
      mrp: Number(i.mrp),
      discountValue: Number(i.discountValue),
      discountAmount: Number(i.discountAmount),
      taxableAmount: Number(i.taxableAmount),
      gstRate: Number(i.gstRate),
      cgstAmount: Number(i.cgstAmount),
      sgstAmount: Number(i.sgstAmount),
      igstAmount: Number(i.igstAmount),
      taxAmount: Number(i.taxAmount),
      lineTotal: Number(i.lineTotal),
    })),
    payments: inv.payments?.map((p: any) => ({ ...p, amount: Number(p.amount) })),
  };
}

posRouter.get(
  '/invoices',
  requirePermission('invoices.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const from = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to + 'T23:59:59.999Z') : undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 25);

    const where = {
      ...(branchId ? { branchId } : {}),
      ...(status ? { status: status as any } : {}),
      ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
      ...(q
        ? {
            OR: [
              { invoiceNumber: { contains: q, mode: 'insensitive' as const } },
              { customer: { name: { contains: q, mode: 'insensitive' as const } } },
              { customer: { phone: { contains: q, mode: 'insensitive' as const } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          branch: { select: { code: true, name: true } },
          cashier: { select: { name: true } },
          customer: { select: { id: true, name: true, phone: true, email: true } },
          payments: true,
        },
      }),
      prisma.invoice.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map(serializeInvoice),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

posRouter.get(
  '/invoices/:id',
  requirePermission('invoices.view'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: {
        branch: true,
        cashier: { select: { name: true, email: true } },
        customer: true,
        items: true,
        payments: true,
        returns: { select: { id: true, returnNumber: true, status: true, totalRefundAmount: true, createdAt: true } },
      },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);
    res.json({ success: true, data: serializeInvoice(inv) });
  })
);

posRouter.get(
  '/invoices/:id/pdf',
  requirePermission('invoices.view'),
  asyncHandler(async (req, res) => {
    const formatParam = String(req.query.format || 'A4').toUpperCase();
    const format = formatParam === 'THERMAL_58' ? 'THERMAL_58' : formatParam === 'THERMAL_80' ? 'THERMAL_80' : 'A4';
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: {
        branch: true,
        cashier: { select: { name: true } },
        customer: true,
        items: true,
        payments: true,
      },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);

    const config = await getActiveAppConfig();
    const cachedPdf = readStoredInvoicePdf(inv.pdfStoragePath);
    const forceBilzetBranding = await shouldForceBilzetBranding(inv.branch?.tenantId);
    const pdfBuffer = format === 'A4' && cachedPdf ? cachedPdf : await generateInvoicePdf(serializeInvoice(inv), config, format, { forceBilzetBranding });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${inv.invoiceNumber}-${format}.pdf"`);
    res.send(pdfBuffer);
  })
);

// ---- Cancel Invoice (atomic stock restoration, immutable CANCELLED audit record) ----
posRouter.post(
  '/invoices/:id/cancel',
  requirePermission('invoices.cancel'),
  asyncHandler(async (req, res) => {
    const { reason } = z.object({ reason: z.string().trim().min(3, 'Cancellation reason is required.').max(300) }).parse(req.body);
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { items: true, payments: true, customer: true, branch: true },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);
    if (inv.status === 'CANCELLED') {
      throw new AppError(409, 'This invoice has already been cancelled.', 'ALREADY_CANCELLED');
    }

    const cancelled = await prisma.$transaction(async (tx) => {
      for (const item of inv.items) {
        const remainingQty = new Decimal(item.quantity).sub(item.returnedQty);
        if (remainingQty.gt(0)) {
          await applyAtomicStockChange({
            tx,
            branchId: inv.branchId,
            productId: item.productId,
            variantId: item.variantId,
            batchId: item.batchId,
            qtyDelta: remainingQty.toFixed(3),
            type: 'SALE_CANCEL_RESTORE',
            unitCost: item.unitCost.toString(),
            referenceType: 'INVOICE_CANCEL',
            referenceId: inv.invoiceNumber,
            reason: `Cancelled invoice ${inv.invoiceNumber}: ${reason}`,
            performedById: req.auth!.userId,
          });
        }
      }

      if (inv.customer) {
        const creditPayment = inv.payments
          .filter((p) => p.method === 'CREDIT' || p.method === 'STORE_CREDIT')
          .reduce((acc, p) => acc.add(p.amount), new Decimal(0));
        await tx.customer.update({
          where: { id: inv.customer.id },
          data: {
            loyaltyPoints: { decrement: inv.loyaltyEarned - inv.loyaltyRedeemed },
            ...(creditPayment.gt(0) ? { outstandingBalance: { decrement: Decimal.min(creditPayment, new Decimal(inv.customer.outstandingBalance)).toFixed(2) } } : {}),
          },
        });
      }

      return tx.invoice.update({
        where: { id: inv.id },
        data: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelReason: reason,
          cancelledById: req.auth!.userId,
        },
      });
    });

    await recordAudit({
      req,
      branchId: inv.branchId,
      tenantId: inv.branch.tenantId,
      userId: req.auth!.userId,
      action: 'INVOICE_CANCELLED',
      entityType: 'Invoice',
      entityId: inv.id,
      after: { invoiceNumber: inv.invoiceNumber, reason },
    });

    res.json({ success: true, data: cancelled });
  })
);

posRouter.post(
  '/invoices/:id/reprint',
  requirePermission('invoices.reprint'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({ where: { id: req.params.id } });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);
    const updated = await prisma.invoice.update({
      where: { id: inv.id },
      data: { reprintCount: { increment: 1 } },
    });
    await recordAudit({ req, branchId: inv.branchId, userId: req.auth!.userId, action: 'INVOICE_REPRINTED', entityType: 'Invoice', entityId: inv.id });
    res.json({ success: true, data: { reprintCount: updated.reprintCount } });
  })
);

posRouter.post(
  '/invoices/:id/share-email',
  requirePermission('invoices.share'),
  requireFeature('email_automation'),
  asyncHandler(async (req, res) => {
    const { email } = z.object({ email: z.string().trim().email() }).parse(req.body);
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { branch: true, cashier: { select: { name: true } }, customer: true, items: true, payments: true },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);

    const config = await getActiveAppConfig();
    const delivery = await dispatchInvoiceEmail({
      inv,
      recipient: email,
      config,
      sentById: req.auth!.userId,
    });

    res.json({ success: true, data: delivery });
  })
);

posRouter.get(
  '/invoices/:id/email-logs',
  requirePermission('invoices.view'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({ where: { id: req.params.id }, select: { id: true, branchId: true } });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);
    const logs = await prisma.invoiceEmailLog.findMany({
      where: { invoiceId: inv.id },
      orderBy: { createdAt: 'desc' },
      include: { sentBy: { select: { name: true } } },
    });
    res.json({ success: true, data: logs });
  })
);

posRouter.get(
  '/invoices/:id/whatsapp-link',
  requirePermission('invoices.share'),
  requireFeature('whatsapp_automation'),
  asyncHandler(async (req, res) => {
    const inv = await prisma.invoice.findUnique({
      where: { id: req.params.id },
      include: { customer: true },
    });
    if (!inv) throw new AppError(404, 'Invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, inv.branchId);

    const config = await getActiveAppConfig();
    const message = renderTemplate(config.notificationTemplates.whatsappInvoiceTemplate, {
      businessName: config.themeConfig.businessName,
      invoiceNumber: inv.invoiceNumber,
      date: inv.createdAt.toLocaleDateString('en-IN'),
      grandTotal: `${config.billingRules.currencySymbol}${Number(inv.grandTotal).toFixed(2)}`,
      paymentStatus: inv.paymentStatus,
    });

    const rawPhone = (typeof req.query.phone === 'string' && req.query.phone) || inv.customer?.phone || '';
    const digits = rawPhone.replace(/\D/g, '');
    const fullPhone = digits.length === 10 ? `${env.WHATSAPP_COUNTRY_CODE}${digits}` : digits;
    const url = fullPhone
      ? `https://wa.me/${fullPhone}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;

    res.json({ success: true, data: { url, message, phone: fullPhone } });
  })
);
