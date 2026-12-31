import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveBranchId, resolveOptionalBranchFilter } from '../lib/branch.js';
import { applyAtomicStockChange } from '../lib/inventory.js';
import { nextDocumentNumber } from '../lib/sequence.js';
import { getActiveAppConfig } from '../lib/configService.js';
import { recordAudit } from '../lib/audit.js';

export const returnsRouter = Router();
returnsRouter.use(requireAuth, requireTenantDataAccess);

returnsRouter.get(
  '/',
  requirePermission('returns.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const items = await prisma.returnRecord.findMany({
      where: branchId ? { branchId } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        invoice: { select: { invoiceNumber: true, grandTotal: true } },
        customer: { select: { name: true, phone: true } },
        branch: { select: { code: true, name: true } },
        requestedBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        items: { include: { product: { select: { name: true, sku: true } } } },
      },
    });

    res.json({
      success: true,
      data: items.map((r) => ({
        ...r,
        subtotal: Number(r.subtotal),
        taxTotal: Number(r.taxTotal),
        totalRefundAmount: Number(r.totalRefundAmount),
        items: r.items.map((i) => ({
          ...i,
          quantity: Number(i.quantity),
          unitPrice: Number(i.unitPrice),
          taxAmount: Number(i.taxAmount),
          refundAmount: Number(i.refundAmount),
        })),
      })),
    });
  })
);

returnsRouter.post(
  '/',
  requirePermission('returns.create'),
  requireFeature('returns_refunds'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      invoiceId: z.string().min(1),
      type: z.enum(['RETURN', 'EXCHANGE']).default('RETURN'),
      reason: z.string().trim().min(3).max(300),
      refundMethod: z.enum(['CASH', 'UPI', 'CARD', 'STORE_CREDIT', 'EXCHANGE']).default('CASH'),
      notes: z.string().max(400).default(''),
      autoApprove: z.boolean().default(false),
      items: z.array(
        z.object({
          invoiceItemId: z.string().min(1),
          quantity: z.coerce.number().positive(),
          condition: z.enum(['GOOD', 'DAMAGED', 'EXPIRED']).default('GOOD'),
          restockEligible: z.boolean().default(true),
        })
      ).min(1),
    }).parse(req.body);

    const invoice = await prisma.invoice.findUnique({
      where: { id: parsed.invoiceId },
      include: { branch: true, items: true },
    });
    if (!invoice) throw new AppError(404, 'Original invoice not found.', 'NOT_FOUND');
    resolveBranchId(req, invoice.branchId);

    const config = await getActiveAppConfig();
    const ageDays = (Date.now() - invoice.createdAt.getTime()) / (86400 * 1000);
    if (ageDays > config.billingRules.defaultReturnWindowDays && !['SUPER_ADMIN', 'STORE_ADMIN'].includes(req.auth!.roleKey)) {
      throw new AppError(400, `Return window (${config.billingRules.defaultReturnWindowDays} days) has expired.`, 'RETURN_WINDOW_EXPIRED');
    }

    const invItemMap = new Map(invoice.items.map((i) => [i.id, i]));
    let subtotal = new Decimal(0);
    let taxTotal = new Decimal(0);
    let totalRefund = new Decimal(0);

    const returnLineData = parsed.items.map((reqLine) => {
      const invLine = invItemMap.get(reqLine.invoiceItemId);
      if (!invLine) throw new AppError(404, 'Invoice line item not found.', 'NOT_FOUND');
      const remainingQty = new Decimal(invLine.quantity).sub(invLine.returnedQty);
      const reqQty = new Decimal(reqLine.quantity);
      if (reqQty.gt(remainingQty)) {
        throw new AppError(
          409,
          `Return quantity (${reqQty}) exceeds remaining returnable quantity (${remainingQty}) for ${invLine.productName}.`,
          'EXCEEDS_RETURNABLE_QTY'
        );
      }

      const ratio = reqQty.div(new Decimal(invLine.quantity));
      const lineRefund = new Decimal(invLine.lineTotal).mul(ratio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineTax = new Decimal(invLine.taxAmount).mul(ratio).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const lineSub = lineRefund.sub(lineTax);

      subtotal = subtotal.add(lineSub);
      taxTotal = taxTotal.add(lineTax);
      totalRefund = totalRefund.add(lineRefund);

      return {
        invoiceItemId: invLine.id,
        productId: invLine.productId,
        variantId: invLine.variantId,
        batchId: invLine.batchId,
        quantity: reqQty.toFixed(3),
        unitPrice: invLine.unitPrice.toString(),
        taxAmount: lineTax.toFixed(2),
        refundAmount: lineRefund.toFixed(2),
        restockEligible: reqLine.condition === 'GOOD' && reqLine.restockEligible,
        condition: reqLine.condition,
      };
    });

    if (parsed.refundMethod === 'STORE_CREDIT' && !invoice.customerId) {
      throw new AppError(400, 'Store credit refunds require a registered customer on the original invoice.', 'CUSTOMER_REQUIRED');
    }

    const canApprove = parsed.autoApprove && (req.auth!.roleKey === 'SUPER_ADMIN' || req.auth!.permissions.has('returns.approve'));

    const record = await prisma.$transaction(async (tx) => {
      const returnNumber = await nextDocumentNumber(tx, invoice.branchId, invoice.branch.code, 'RET');
      const created = await tx.returnRecord.create({
        data: {
          returnNumber,
          invoiceId: invoice.id,
          branchId: invoice.branchId,
          counterId: invoice.counterId,
          customerId: invoice.customerId,
          type: parsed.type,
          status: canApprove ? 'COMPLETED' : 'PENDING_APPROVAL',
          reason: parsed.reason,
          refundMethod: parsed.refundMethod,
          subtotal: subtotal.toFixed(2),
          taxTotal: taxTotal.toFixed(2),
          totalRefundAmount: totalRefund.toFixed(2),
          requestedById: req.auth!.userId,
          approvedById: canApprove ? req.auth!.userId : null,
          approvedAt: canApprove ? new Date() : null,
          creditNoteNumber: canApprove ? await nextDocumentNumber(tx, invoice.branchId, invoice.branch.code, 'CN') : null,
          notes: parsed.notes,
          items: { create: returnLineData },
        },
        include: { items: true },
      });

      if (canApprove) {
        await finalizeApprovedReturn(tx, created.id, invoice.branchId, req.auth!.userId);
      }

      return created;
    });

    await recordAudit({
      req,
      branchId: invoice.branchId,
      userId: req.auth!.userId,
      action: canApprove ? 'RETURN_COMPLETED' : 'RETURN_REQUESTED',
      entityType: 'ReturnRecord',
      entityId: record.id,
      after: { returnNumber: record.returnNumber, totalRefund: totalRefund.toFixed(2) },
    });

    res.status(201).json({ success: true, data: record });
  })
);

async function finalizeApprovedReturn(tx: any, returnId: string, branchId: string, approverId: string) {
  const ret = await tx.returnRecord.findUnique({
    where: { id: returnId },
    include: { items: true, invoice: { include: { items: true } } },
  });
  if (!ret) throw new AppError(404, 'Return not found.', 'NOT_FOUND');

  for (const item of ret.items) {
    // Re-check returned quantity atomically to prevent double returns
    const invItem = await tx.invoiceItem.findUnique({ where: { id: item.invoiceItemId } });
    const nextReturned = new Decimal(invItem.returnedQty).add(item.quantity);
    if (nextReturned.gt(new Decimal(invItem.quantity))) {
      throw new AppError(409, 'Return exceeds remaining invoice line quantity.', 'EXCEEDS_RETURNABLE_QTY');
    }
    await tx.invoiceItem.update({
      where: { id: item.invoiceItemId },
      data: { returnedQty: nextReturned.toFixed(3) },
    });

    if (item.restockEligible && item.condition === 'GOOD') {
      await applyAtomicStockChange({
        tx,
        branchId,
        productId: item.productId,
        variantId: item.variantId,
        batchId: item.batchId,
        qtyDelta: item.quantity.toString(),
        type: 'RETURN_RESTORE',
        referenceType: 'RETURN',
        referenceId: ret.returnNumber,
        reason: `Stock restored from return ${ret.returnNumber}`,
        performedById: approverId,
      });
    }
  }

  // Credit store credit wallet if applicable
  if (ret.refundMethod === 'STORE_CREDIT' && ret.customerId) {
    await tx.customer.update({
      where: { id: ret.customerId },
      data: { storeCredit: { increment: ret.totalRefundAmount.toString() } },
    });
  }

  // Update invoice status (never delete original financial record!)
  const updatedItems = await tx.invoiceItem.findMany({ where: { invoiceId: ret.invoiceId } });
  const allReturned = updatedItems.every((i: any) => new Decimal(i.returnedQty).gte(new Decimal(i.quantity)));
  await tx.invoice.update({
    where: { id: ret.invoiceId },
    data: { status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED' },
  });
}

returnsRouter.post(
  '/:id/approve',
  requirePermission('returns.approve'),
  asyncHandler(async (req, res) => {
    const updated = await prisma.$transaction(async (tx) => {
      const ret = await tx.returnRecord.findUnique({ where: { id: req.params.id }, include: { branch: true } });
      if (!ret) throw new AppError(404, 'Return record not found.', 'NOT_FOUND');
      resolveBranchId(req, ret.branchId);
      if (ret.status !== 'PENDING_APPROVAL') {
        throw new AppError(409, 'Only pending returns can be approved.', 'INVALID_STATUS');
      }

      const creditNoteNumber = await nextDocumentNumber(tx, ret.branchId, ret.branch.code, 'CN');
      await tx.returnRecord.update({
        where: { id: ret.id },
        data: { status: 'COMPLETED', approvedById: req.auth!.userId, approvedAt: new Date(), creditNoteNumber },
      });
      await finalizeApprovedReturn(tx, ret.id, ret.branchId, req.auth!.userId);
      return tx.returnRecord.findUnique({ where: { id: ret.id }, include: { items: true } });
    });

    await recordAudit({ req, branchId: updated!.branchId, userId: req.auth!.userId, action: 'RETURN_APPROVED', entityType: 'ReturnRecord', entityId: updated!.id });
    res.json({ success: true, data: updated });
  })
);

returnsRouter.post(
  '/:id/reject',
  requirePermission('returns.approve'),
  asyncHandler(async (req, res) => {
    const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 300) : '';
    const ret = await prisma.returnRecord.findUnique({ where: { id: req.params.id } });
    if (!ret) throw new AppError(404, 'Return record not found.', 'NOT_FOUND');
    resolveBranchId(req, ret.branchId);
    if (ret.status !== 'PENDING_APPROVAL') throw new AppError(409, 'Only pending returns can be rejected.', 'INVALID_STATUS');
    const updated = await prisma.returnRecord.update({
      where: { id: ret.id },
      data: { status: 'REJECTED', approvedById: req.auth!.userId, approvedAt: new Date(), notes },
    });
    res.json({ success: true, data: updated });
  })
);
