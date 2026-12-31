import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireTenantDataAccess } from '../middleware/auth.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import { resolveBranchId } from '../lib/branch.js';
import { applyAtomicStockChange } from '../lib/inventory.js';

export const syncRouter = Router();
syncRouter.use(requireAuth, requireTenantDataAccess);

/** Pull cloud catalog/customers for offline-first desktop SQLite cache (respects subscription offline policy). */
syncRouter.get(
  '/pull',
  asyncHandler(async (req, res) => {
    const tid = req.auth!.tenantId!;
    const ent = await getTenantEntitlements(tid);
    const offlineAllowed = ent.limits.offlineAllowed ?? ent.effectivePlanCode !== 'FREE';
    if (!offlineAllowed) {
      throw new AppError(402, 'Offline desktop synchronization requires Silver, Gold, or an active Premium trial.', 'OFFLINE_LOCKED');
    }

    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const [products, customers, units, categories, brands] = await Promise.all([
      prisma.product.findMany({
        where: { tenantId: tid, isActive: true },
        include: { unit: true, inventories: { where: { branchId, variantId: null } } },
      }),
      prisma.customer.findMany({ where: { tenantId: tid, isActive: true } }),
      prisma.unit.findMany({ where: { isActive: true } }),
      prisma.category.findMany({ where: { tenantId: tid, isActive: true } }),
      prisma.brand.findMany({ where: { tenantId: tid, isActive: true } }),
    ]);

    res.json({
      success: true,
      data: {
        serverTime: new Date().toISOString(),
        branchId,
        products: products.map((p) => ({
          id: p.id,
          offlineId: p.offlineId,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode,
          hsnCode: p.hsnCode,
          unitCode: p.unit.code,
          purchasePrice: Number(p.purchasePrice),
          sellingPrice: Number(p.sellingPrice),
          mrp: Number(p.mrp),
          gstRate: Number(p.gstRate),
          reorderLevel: Number(p.reorderLevel),
          stockOnHand: p.inventories[0] ? Number(p.inventories[0].qtyOnHand) : 0,
          updatedAt: p.updatedAt.toISOString(),
        })),
        customers: customers.map((c) => ({
          id: c.id,
          offlineId: c.offlineId,
          code: c.code,
          name: c.name,
          phone: c.phone,
          email: c.email,
          gstin: c.gstin,
          address: c.address,
          whatsappOptIn: c.whatsappOptIn,
        })),
        units,
        categories,
        brands,
      },
    });
  })
);

/** Idempotent push of offline desktop SQLite records (products, customers, stock movements). */
syncRouter.post(
  '/push',
  asyncHandler(async (req, res) => {
    const tid = req.auth!.tenantId!;
    const branchId = resolveBranchId(req, typeof req.body?.branchId === 'string' ? req.body.branchId : undefined);
    const parsed = z.object({
      deviceId: z.string().min(1).max(120),
      products: z.array(z.object({
        offlineId: z.string().min(1),
        name: z.string().min(1),
        sku: z.string().min(1),
        barcode: z.string().optional().nullable(),
        hsnCode: z.string().default(''),
        unitCode: z.string().default('PCS'),
        purchasePrice: z.coerce.number().min(0),
        sellingPrice: z.coerce.number().min(0),
        mrp: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
        reorderLevel: z.coerce.number().min(0).default(5),
        openingStock: z.coerce.number().min(0).default(0),
      })).default([]),
      customers: z.array(z.object({
        offlineId: z.string().min(1),
        name: z.string().min(1),
        phone: z.string().default(''),
        email: z.string().default(''),
        gstin: z.string().default(''),
        address: z.string().default(''),
      })).default([]),
    }).parse(req.body);

    const results: Array<{ entityType: string; offlineId: string; status: string; cloudId?: string; error?: string }> = [];
    const units = await prisma.unit.findMany();
    const unitMap = new Map(units.map((u) => [u.code.toUpperCase(), u.id]));
    const fallbackUnitId = unitMap.get('PCS') || units[0]?.id;

    for (const p of parsed.products) {
      try {
        const existingSync = await prisma.syncRecord.findUnique({
          where: { tenantId_entityType_offlineId: { tenantId: tid, entityType: 'PRODUCT', offlineId: p.offlineId } },
        });
        if (existingSync?.cloudId) {
          results.push({ entityType: 'PRODUCT', offlineId: p.offlineId, status: 'ALREADY_SYNCED', cloudId: existingSync.cloudId });
          continue;
        }
        const skuUpper = p.sku.toUpperCase();
        const dup = await prisma.product.findFirst({
          where: { tenantId: tid, OR: [{ sku: skuUpper }, ...(p.barcode ? [{ barcode: p.barcode }] : [])] },
        });
        if (dup) {
          await prisma.syncRecord.upsert({
            where: { tenantId_entityType_offlineId: { tenantId: tid, entityType: 'PRODUCT', offlineId: p.offlineId } },
            update: { status: 'CONFLICT', cloudId: dup.id, errorMessage: `SKU/barcode conflict with ${dup.sku}` },
            create: { tenantId: tid, branchId, deviceId: parsed.deviceId, entityType: 'PRODUCT', offlineId: p.offlineId, cloudId: dup.id, status: 'CONFLICT', errorMessage: `SKU/barcode conflict with ${dup.sku}` },
          });
          results.push({ entityType: 'PRODUCT', offlineId: p.offlineId, status: 'CONFLICT', cloudId: dup.id, error: `SKU/barcode already exists: ${dup.sku}` });
          continue;
        }

        const created = await prisma.$transaction(async (tx) => {
          const prod = await tx.product.create({
            data: {
              tenantId: tid,
              offlineId: p.offlineId,
              name: p.name,
              sku: skuUpper,
              barcode: p.barcode || null,
              hsnCode: p.hsnCode,
              unitId: unitMap.get(p.unitCode.toUpperCase()) || fallbackUnitId!,
              purchasePrice: p.purchasePrice,
              sellingPrice: p.sellingPrice,
              mrp: p.mrp,
              gstRate: p.gstRate,
              reorderLevel: p.reorderLevel,
            },
          });
          if (p.openingStock > 0) {
            await applyAtomicStockChange({
              tx,
              branchId,
              productId: prod.id,
              qtyDelta: p.openingStock,
              type: 'OPENING',
              unitCost: p.purchasePrice,
              referenceType: 'OFFLINE_SYNC',
              referenceId: p.offlineId,
              reason: 'Synced from desktop offline SQLite',
              performedById: req.auth!.userId,
            });
          }
          await tx.syncRecord.create({
            data: { tenantId: tid, branchId, deviceId: parsed.deviceId, entityType: 'PRODUCT', offlineId: p.offlineId, cloudId: prod.id, status: 'SYNCED' },
          });
          return prod;
        });
        results.push({ entityType: 'PRODUCT', offlineId: p.offlineId, status: 'SYNCED', cloudId: created.id });
      } catch (e: any) {
        results.push({ entityType: 'PRODUCT', offlineId: p.offlineId, status: 'FAILED', error: e?.message || 'Sync failed' });
      }
    }

    for (const c of parsed.customers) {
      try {
        const existingSync = await prisma.syncRecord.findUnique({
          where: { tenantId_entityType_offlineId: { tenantId: tid, entityType: 'CUSTOMER', offlineId: c.offlineId } },
        });
        if (existingSync?.cloudId) {
          results.push({ entityType: 'CUSTOMER', offlineId: c.offlineId, status: 'ALREADY_SYNCED', cloudId: existingSync.cloudId });
          continue;
        }
        const count = await prisma.customer.count({ where: { tenantId: tid } });
        const created = await prisma.$transaction(async (tx) => {
          const cust = await tx.customer.create({
            data: {
              tenantId: tid,
              offlineId: c.offlineId,
              code: `CUS-${String(count + 1).padStart(4, '0')}`,
              name: c.name,
              phone: c.phone,
              email: c.email,
              gstin: c.gstin,
              address: c.address,
            },
          });
          await tx.syncRecord.create({
            data: { tenantId: tid, branchId, deviceId: parsed.deviceId, entityType: 'CUSTOMER', offlineId: c.offlineId, cloudId: cust.id, status: 'SYNCED' },
          });
          return cust;
        });
        results.push({ entityType: 'CUSTOMER', offlineId: c.offlineId, status: 'SYNCED', cloudId: created.id });
      } catch (e: any) {
        results.push({ entityType: 'CUSTOMER', offlineId: c.offlineId, status: 'FAILED', error: e?.message || 'Sync failed' });
      }
    }

    res.json({ success: true, data: { results } });
  })
);
