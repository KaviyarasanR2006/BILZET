import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveBranchId, resolveOptionalBranchFilter } from '../lib/branch.js';
import { applyAtomicStockChange } from '../lib/inventory.js';
import { nextDocumentNumber } from '../lib/sequence.js';
import { recordAudit } from '../lib/audit.js';

export const inventoryRouter = Router();
inventoryRouter.use(requireAuth, requireTenantDataAccess);

// ---- Branch Stock Overview & Valuation ----
inventoryRouter.get(
  '/stock',
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all'; // all | low | out
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 40);

    const rows = await prisma.branchInventory.findMany({
      where: {
        branchId,
        ...(q
          ? {
              product: {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { sku: { contains: q, mode: 'insensitive' } },
                  { barcode: { contains: q, mode: 'insensitive' } },
                ],
              },
            }
          : {}),
      },
      include: {
        product: {
          include: {
            unit: { select: { code: true } },
            category: { select: { name: true } },
          },
        },
        variant: { select: { id: true, name: true, sku: true } },
      },
      orderBy: { product: { name: 'asc' } },
    });

    let totalValueCost = new Decimal(0);
    let totalValueRetail = new Decimal(0);
    let lowStockCount = 0;
    let outOfStockCount = 0;

    const enriched = rows.map((r) => {
      const qty = new Decimal(r.qtyOnHand);
      const avgCost = new Decimal(r.averageCost || r.product.purchasePrice);
      const sellPrice = new Decimal(r.product.sellingPrice);
      const reorder = new Decimal(r.product.reorderLevel);
      const isOut = qty.lte(0);
      const isLow = qty.lte(reorder);
      if (isOut) outOfStockCount++;
      if (isLow) lowStockCount++;

      const costVal = Decimal.max(0, qty).mul(avgCost);
      const retailVal = Decimal.max(0, qty).mul(sellPrice);
      totalValueCost = totalValueCost.add(costVal);
      totalValueRetail = totalValueRetail.add(retailVal);

      return {
        id: r.id,
        branchId: r.branchId,
        productId: r.productId,
        variantId: r.variantId,
        productName: r.product.name + (r.variant ? ` (${r.variant.name})` : ''),
        sku: r.variant?.sku ?? r.product.sku,
        barcode: r.product.barcode,
        category: r.product.category?.name ?? '-',
        unit: r.product.unit.code,
        qtyOnHand: Number(qty.toFixed(3)),
        minStockLevel: Number(r.product.minStockLevel),
        reorderLevel: Number(reorder),
        averageCost: Number(avgCost.toFixed(2)),
        sellingPrice: Number(sellPrice.toFixed(2)),
        valuationAtCost: Number(costVal.toFixed(2)),
        valuationAtRetail: Number(retailVal.toFixed(2)),
        isLowStock: isLow,
        isOutOfStock: isOut,
        updatedAt: r.updatedAt,
      };
    });

    const filtered = enriched.filter((item) => {
      if (filter === 'low') return item.isLowStock;
      if (filter === 'out') return item.isOutOfStock;
      return true;
    });

    const start = (page - 1) * limit;
    res.json({
      success: true,
      data: {
        summary: {
          totalSkus: enriched.length,
          lowStockCount,
          outOfStockCount,
          totalValueAtCost: Number(totalValueCost.toFixed(2)),
          totalValueAtRetail: Number(totalValueRetail.toFixed(2)),
        },
        items: filtered.slice(start, start + limit),
        total: filtered.length,
        page,
        limit,
      },
    });
  })
);

// ---- Expiring Batches Alert ----
inventoryRouter.get(
  '/expiring-batches',
  requirePermission('inventory.view'),
  requireFeature('batch_expiry'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const cutoff = new Date(Date.now() + days * 86400 * 1000);

    const batches = await prisma.productBatch.findMany({
      where: {
        ...(branchId ? { branchId } : {}),
        qtyOnHand: { gt: 0 },
        expiryDate: { lte: cutoff },
      },
      orderBy: { expiryDate: 'asc' },
      include: {
        product: { select: { name: true, sku: true } },
        branch: { select: { code: true, name: true } },
      },
    });

    res.json({
      success: true,
      data: batches.map((b) => ({
        id: b.id,
        branch: b.branch,
        productName: b.product.name,
        sku: b.product.sku,
        batchNumber: b.batchNumber,
        expiryDate: b.expiryDate,
        qtyOnHand: Number(b.qtyOnHand),
        isExpired: b.expiryDate ? b.expiryDate < new Date() : false,
      })),
    });
  })
);

// ---- Stock In / Stock Out / Adjustment / Damaged / Returned / Opening ----
inventoryRouter.post(
  '/adjust',
  requirePermission('inventory.adjust'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      branchId: z.string().optional(),
      productId: z.string().min(1),
      variantId: z.string().optional().nullable(),
      batchId: z.string().optional().nullable(),
      type: z.enum(['OPENING', 'ADJUSTMENT_ADD', 'ADJUSTMENT_SUB', 'DAMAGED', 'EXPIRED', 'RETURN_RESTORE']),
      quantity: z.coerce.number().positive(),
      unitCost: z.coerce.number().min(0).optional(),
      reason: z.string().trim().min(2, 'Reason is required for stock movements.').max(300),
    });
    const parsed = schema.parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const prod = await prisma.product.findFirst({ where: { id: parsed.productId, tenantId: req.auth!.tenantId } });
    if (!prod) throw new AppError(404, 'Product not found in your shop.', 'NOT_FOUND');
    const isAdd = ['OPENING', 'ADJUSTMENT_ADD', 'RETURN_RESTORE'].includes(parsed.type);
    const qtyDelta = isAdd ? parsed.quantity : -parsed.quantity;

    const result = await prisma.$transaction((tx) =>
      applyAtomicStockChange({
        tx,
        branchId,
        productId: parsed.productId,
        variantId: parsed.variantId || null,
        batchId: parsed.batchId || null,
        qtyDelta,
        type: parsed.type,
        unitCost: parsed.unitCost,
        referenceType: 'MANUAL_ADJUST',
        referenceId: parsed.type,
        reason: parsed.reason,
        performedById: req.auth!.userId,
        allowNegative: false,
      })
    );

    await recordAudit({
      req,
      branchId,
      userId: req.auth!.userId,
      action: `STOCK_${parsed.type}`,
      entityType: 'BranchInventory',
      entityId: parsed.productId,
      after: { qtyDelta, reason: parsed.reason, balanceAfter: result.balanceAfter },
    });

    res.status(201).json({ success: true, data: result });
  })
);

// ---- Stock Movement History & Audit ----
inventoryRouter.get(
  '/movements',
  requirePermission('inventory.audit'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const productId = typeof req.query.productId === 'string' && req.query.productId ? req.query.productId : undefined;
    const type = typeof req.query.type === 'string' && req.query.type ? req.query.type : undefined;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 40);

    const where = {
      ...(branchId ? { branchId } : {}),
      ...(productId ? { productId } : {}),
      ...(type ? { type: type as any } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.stockMovement.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          product: { select: { name: true, sku: true } },
          branch: { select: { code: true, name: true } },
          performedBy: { select: { name: true, email: true } },
        },
      }),
      prisma.stockMovement.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map((m) => ({
          ...m,
          qtyDelta: Number(m.qtyDelta),
          balanceBefore: Number(m.balanceBefore),
          balanceAfter: Number(m.balanceAfter),
          unitCost: Number(m.unitCost),
        })),
        total,
        page,
        limit,
      },
    });
  })
);

// ---- Branch-to-Branch Stock Transfers ----
inventoryRouter.get(
  '/transfers',
  requirePermission('inventory.view'),
  asyncHandler(async (req, res) => {
    const hasAll = req.auth!.roleKey === 'SUPER_ADMIN' || req.auth!.permissions.has('admin.all_branches');
    const bid = req.auth!.branchId;
    const transfers = await prisma.stockTransfer.findMany({
      where: hasAll ? { fromBranch: { tenantId: req.auth!.tenantId } } : { OR: [{ fromBranchId: bid ?? '' }, { toBranchId: bid ?? '' }] },
      orderBy: { createdAt: 'desc' },
      take: 50,
      include: {
        fromBranch: { select: { id: true, code: true, name: true } },
        toBranch: { select: { id: true, code: true, name: true } },
        requestedBy: { select: { name: true } },
        items: { include: { product: { select: { name: true, sku: true } } } },
      },
    });
    res.json({ success: true, data: transfers });
  })
);

inventoryRouter.post(
  '/transfers',
  requirePermission('inventory.transfer'),
  requireFeature('stock_transfers'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      fromBranchId: z.string().optional(),
      toBranchId: z.string().min(1),
      notes: z.string().max(400).default(''),
      items: z.array(z.object({
        productId: z.string().min(1),
        variantId: z.string().optional().nullable(),
        quantity: z.coerce.number().positive(),
      })).min(1),
    });
    const parsed = schema.parse(req.body);
    const fromBranchId = resolveBranchId(req, parsed.fromBranchId);
    if (fromBranchId === parsed.toBranchId) {
      throw new AppError(400, 'Source and destination branches must be different.', 'SAME_BRANCH');
    }

    const fromBranch = await prisma.branch.findUnique({ where: { id: fromBranchId } });
    if (!fromBranch) throw new AppError(404, 'Source branch not found.', 'NOT_FOUND');

    const transfer = await prisma.$transaction(async (tx) => {
      const transferNumber = await nextDocumentNumber(tx, fromBranchId, fromBranch.code, 'TRF');
      return tx.stockTransfer.create({
        data: {
          transferNumber,
          fromBranchId,
          toBranchId: parsed.toBranchId,
          status: 'PENDING',
          notes: parsed.notes,
          requestedById: req.auth!.userId,
          items: {
            create: parsed.items.map((i) => ({
              productId: i.productId,
              variantId: i.variantId || null,
              qtyRequested: i.quantity,
            })),
          },
        },
        include: { items: true },
      });
    });

    await recordAudit({ req, branchId: fromBranchId, userId: req.auth!.userId, action: 'TRANSFER_CREATED', entityType: 'StockTransfer', entityId: transfer.id, after: transfer });
    res.status(201).json({ success: true, data: transfer });
  })
);

inventoryRouter.post(
  '/transfers/:id/dispatch',
  requirePermission('inventory.transfer.approve'),
  asyncHandler(async (req, res) => {
    const updated = await prisma.$transaction(async (tx) => {
      const trf = await tx.stockTransfer.findUnique({ where: { id: req.params.id }, include: { items: true } });
      if (!trf) throw new AppError(404, 'Transfer not found.', 'NOT_FOUND');
      if (trf.status !== 'PENDING') throw new AppError(409, 'Only pending transfers can be dispatched.', 'INVALID_STATUS');

      for (const item of trf.items) {
        await applyAtomicStockChange({
          tx,
          branchId: trf.fromBranchId,
          productId: item.productId,
          variantId: item.variantId,
          qtyDelta: new Decimal(item.qtyRequested).neg().toFixed(3),
          type: 'TRANSFER_OUT',
          referenceType: 'STOCK_TRANSFER',
          referenceId: trf.transferNumber,
          reason: `Dispatched to branch ${trf.toBranchId}`,
          performedById: req.auth!.userId,
        });
        await tx.stockTransferItem.update({
          where: { id: item.id },
          data: { qtyTransferred: item.qtyRequested },
        });
      }

      return tx.stockTransfer.update({
        where: { id: trf.id },
        data: { status: 'IN_TRANSIT', approvedById: req.auth!.userId, dispatchedAt: new Date() },
      });
    });
    res.json({ success: true, data: updated });
  })
);

inventoryRouter.post(
  '/transfers/:id/receive',
  requirePermission('inventory.transfer.approve'),
  asyncHandler(async (req, res) => {
    const updated = await prisma.$transaction(async (tx) => {
      const trf = await tx.stockTransfer.findUnique({ where: { id: req.params.id }, include: { items: true } });
      if (!trf) throw new AppError(404, 'Transfer not found.', 'NOT_FOUND');
      if (trf.status !== 'IN_TRANSIT') throw new AppError(409, 'Only in-transit transfers can be received.', 'INVALID_STATUS');

      for (const item of trf.items) {
        await applyAtomicStockChange({
          tx,
          branchId: trf.toBranchId,
          productId: item.productId,
          variantId: item.variantId,
          qtyDelta: new Decimal(item.qtyTransferred).toFixed(3),
          type: 'TRANSFER_IN',
          referenceType: 'STOCK_TRANSFER',
          referenceId: trf.transferNumber,
          reason: `Received from branch ${trf.fromBranchId}`,
          performedById: req.auth!.userId,
        });
      }

      return tx.stockTransfer.update({
        where: { id: trf.id },
        data: { status: 'RECEIVED', receivedById: req.auth!.userId, receivedAt: new Date() },
      });
    });
    res.json({ success: true, data: updated });
  })
);
