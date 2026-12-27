import { Decimal } from 'decimal.js';
import type { Prisma, StockMovementType } from '@prisma/client';
import { AppError } from './errors.js';
import { buildStockKey } from './branch.js';

export interface AdjustStockParams {
  tx: Prisma.TransactionClient;
  branchId: string;
  productId: string;
  variantId?: string | null;
  batchId?: string | null;
  qtyDelta: number | string; // positive to add, negative to deduct
  type: StockMovementType;
  unitCost?: number | string;
  referenceType?: string;
  referenceId?: string;
  reason?: string;
  performedById: string;
  allowNegative?: boolean;
}

/**
 * Concurrency-safe atomic stock update.
 * Inserts row if absent, then locks the BranchInventory row with SELECT ... FOR UPDATE
 * inside the caller's PostgreSQL transaction so concurrent checkouts cannot race
 * or drive stock negative.
 */
export async function applyAtomicStockChange(params: AdjustStockParams) {
  const { tx, branchId, productId, variantId = null, batchId = null } = params;
  const delta = new Decimal(params.qtyDelta).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  if (delta.eq(0)) {
    throw new AppError(400, 'Stock quantity change cannot be zero.', 'INVALID_QTY');
  }

  const key = buildStockKey(branchId, productId, variantId);

  // Ensure row exists before acquiring FOR UPDATE lock
  await tx.branchInventory.upsert({
    where: { stockKey: key },
    update: {},
    create: {
      branchId,
      productId,
      variantId,
      stockKey: key,
      qtyOnHand: 0,
      averageCost: params.unitCost !== undefined ? new Decimal(params.unitCost).toFixed(2) : '0.00',
    },
  });

  // Lock the exact inventory row inside the PostgreSQL transaction
  const locked = await tx.$queryRaw<Array<{ id: string; qtyOnHand: string; averageCost: string }>>`
    SELECT "id", "qtyOnHand"::text, "averageCost"::text
    FROM "BranchInventory"
    WHERE "stockKey" = ${key}
    FOR UPDATE
  `;

  if (!locked.length) {
    throw new AppError(500, 'Failed to lock inventory record.', 'INVENTORY_LOCK_ERROR');
  }

  const currentQty = new Decimal(locked[0].qtyOnHand);
  const currentAvgCost = new Decimal(locked[0].averageCost);
  const newQty = currentQty.add(delta).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);

  if (delta.lt(0) && !params.allowNegative && newQty.lt(0)) {
    throw new AppError(
      409,
      `Insufficient stock. Available: ${currentQty.toFixed(3)}, Requested: ${delta.abs().toFixed(3)}.`,
      'INSUFFICIENT_STOCK',
      { productId, variantId, available: currentQty.toFixed(3), requested: delta.abs().toFixed(3) }
    );
  }

  // Weighted average cost update on inbound purchase receipts
  let nextAvgCost = currentAvgCost;
  const incomingCost = params.unitCost !== undefined ? new Decimal(params.unitCost) : currentAvgCost;
  if (delta.gt(0) && params.type === 'PURCHASE_GRN' && incomingCost.gte(0)) {
    const baseQty = Decimal.max(0, currentQty);
    const totalQty = baseQty.add(delta);
    if (totalQty.gt(0)) {
      nextAvgCost = baseQty
        .mul(currentAvgCost)
        .add(delta.mul(incomingCost))
        .div(totalQty)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }
  }

  await tx.branchInventory.update({
    where: { stockKey: key },
    data: {
      qtyOnHand: newQty.toFixed(3),
      averageCost: nextAvgCost.toFixed(2),
    },
  });

  // Keep batch quantity synchronized when a specific batch is tracked
  if (batchId) {
    const batchRows = await tx.$queryRaw<Array<{ id: string; qtyOnHand: string }>>`
      SELECT "id", "qtyOnHand"::text
      FROM "ProductBatch"
      WHERE "id" = ${batchId} AND "branchId" = ${branchId}
      FOR UPDATE
    `;
    if (batchRows.length) {
      const bQty = new Decimal(batchRows[0].qtyOnHand);
      const bNext = bQty.add(delta).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
      if (delta.lt(0) && !params.allowNegative && bNext.lt(0)) {
        throw new AppError(
          409,
          `Insufficient batch stock. Available: ${bQty.toFixed(3)}.`,
          'INSUFFICIENT_BATCH_STOCK'
        );
      }
      await tx.productBatch.update({
        where: { id: batchId },
        data: { qtyOnHand: bNext.toFixed(3) },
      });
    }
  }

  const movement = await tx.stockMovement.create({
    data: {
      branchId,
      productId,
      variantId,
      batchId,
      type: params.type,
      qtyDelta: delta.toFixed(3),
      balanceBefore: currentQty.toFixed(3),
      balanceAfter: newQty.toFixed(3),
      unitCost: incomingCost.toFixed(2),
      referenceType: params.referenceType ?? '',
      referenceId: params.referenceId ?? '',
      reason: params.reason ?? '',
      performedById: params.performedById,
    },
  });

  return {
    balanceBefore: currentQty.toFixed(3),
    balanceAfter: newQty.toFixed(3),
    averageCost: nextAvgCost.toFixed(2),
    movement,
  };
}
