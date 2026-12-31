import { Router } from 'express';
import { Decimal } from 'decimal.js';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { z } from 'zod';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveBranchId, resolveOptionalBranchFilter } from '../lib/branch.js';
import { applyAtomicStockChange } from '../lib/inventory.js';
import { nextDocumentNumber } from '../lib/sequence.js';
import { recordAudit } from '../lib/audit.js';

export const partiesRouter = Router();
partiesRouter.use(requireAuth, requireTenantDataAccess);

// ============================================================================
// CUSTOMERS & GROUPS
// ============================================================================

partiesRouter.get(
  '/customer-groups',
  requirePermission('customers.view'),
  asyncHandler(async (req, res) => {
    const groups = await prisma.customerGroup.findMany({ where: { tenantId: req.auth!.tenantId! }, orderBy: { name: 'asc' }, include: { _count: { select: { customers: true } } } });
    res.json({ success: true, data: groups });
  })
);

partiesRouter.post(
  '/customer-groups',
  requirePermission('customers.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(1).max(80),
      discountPct: z.coerce.number().min(0).max(50).default(0),
      description: z.string().max(200).default(''),
    }).parse(req.body);
    const group = await prisma.customerGroup.create({ data: { ...parsed, tenantId: req.auth!.tenantId! } });
    res.status(201).json({ success: true, data: group });
  })
);

partiesRouter.get(
  '/customers',
  requirePermission('customers.view'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Number(req.query.limit) || 30);

    const where = {
      tenantId: req.auth!.tenantId!,
      isActive: true,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' as const } },
              { phone: { contains: q, mode: 'insensitive' as const } },
              { email: { contains: q, mode: 'insensitive' as const } },
              { code: { contains: q, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.customer.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        include: { group: true, _count: { select: { invoices: true } } },
      }),
      prisma.customer.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: items.map((c) => ({
          ...c,
          storeCredit: Number(c.storeCredit),
          outstandingBalance: Number(c.outstandingBalance),
          invoiceCount: c._count.invoices,
        })),
        total,
        page,
        limit,
      },
    });
  })
);

partiesRouter.get(
  '/customers/:id/history',
  requirePermission('customers.view'),
  asyncHandler(async (req, res) => {
    const customer = await prisma.customer.findFirst({
      where: { id: req.params.id, tenantId: req.auth!.tenantId! },
      include: {
        group: true,
        invoices: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            invoiceNumber: true,
            grandTotal: true,
            paymentStatus: true,
            status: true,
            loyaltyEarned: true,
            createdAt: true,
          },
        },
      },
    });
    if (!customer) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    res.json({ success: true, data: customer });
  })
);

const CustomerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(25).default(''),
  email: z.string().trim().max(150).default(''),
  gstin: z.string().trim().max(20).default(''),
  address: z.string().max(400).default(''),
  stateCode: z.string().trim().max(4).default('33'),
  whatsappOptIn: z.boolean().optional().default(true),
  groupId: z.string().optional().nullable(),
});

partiesRouter.post(
  '/customers',
  requirePermission('customers.manage'),
  asyncHandler(async (req, res) => {
    const data = CustomerSchema.parse(req.body);
    const count = await prisma.customer.count({ where: { tenantId: req.auth!.tenantId! } });
    const code = `CUS-${String(count + 1).padStart(4, '0')}`;
    const customer = await prisma.customer.create({
      data: { ...data, tenantId: req.auth!.tenantId!, code, groupId: data.groupId || null },
      include: { group: true },
    });
    res.status(201).json({ success: true, data: customer });
  })
);

partiesRouter.put(
  '/customers/:id',
  requirePermission('customers.manage'),
  asyncHandler(async (req, res) => {
    const data = CustomerSchema.partial().parse(req.body);
    const existing = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    const updated = await prisma.customer.update({
      where: { id: existing.id },
      data: { ...data, groupId: data.groupId === '' ? null : data.groupId },
      include: { group: true },
    });
    res.json({ success: true, data: updated });
  })
);

const ALLOWED_CUST_LOGO_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const uploadCustomerLogo = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(env.UPLOAD_ABS_DIR)) fs.mkdirSync(env.UPLOAD_ABS_DIR, { recursive: true });
      cb(null, env.UPLOAD_ABS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `cust-${crypto.randomUUID()}${ALLOWED_CUST_LOGO_EXT.has(ext) ? ext : '.png'}`);
    },
  }),
  limits: { fileSize: env.MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype) || !ALLOWED_CUST_LOGO_EXT.has(ext)) {
      cb(new AppError(400, 'Only PNG, JPG, or WebP logo images are allowed.', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

partiesRouter.post(
  '/customers/:id/logo',
  requirePermission('customers.manage'),
  uploadCustomerLogo.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Please select a logo image.', 'FILE_REQUIRED');
    const existing = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    const logoUrl = `/uploads/${req.file.filename}`;
    const updated = await prisma.customer.update({
      where: { id: existing.id },
      data: { logoUrl },
      include: { group: true },
    });
    res.json({ success: true, data: { logoUrl, customer: updated } });
  })
);

partiesRouter.delete(
  '/customers/:id/logo',
  requirePermission('customers.manage'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.customer.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) throw new AppError(404, 'Customer not found.', 'NOT_FOUND');
    const updated = await prisma.customer.update({
      where: { id: existing.id },
      data: { logoUrl: null },
    });
    res.json({ success: true, data: updated });
  })
);

// ============================================================================
// SUPPLIERS, PURCHASE ORDERS, GOODS RECEIPTS & PAYMENTS
// ============================================================================

partiesRouter.get(
  '/suppliers',
  requirePermission('suppliers.view'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const suppliers = await prisma.supplier.findMany({
      where: {
        tenantId: req.auth!.tenantId!,
        isActive: true,
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { code: { contains: q, mode: 'insensitive' } },
                { phone: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { name: 'asc' },
      include: { _count: { select: { purchaseOrders: true, goodsReceipts: true } } },
    });
    res.json({
      success: true,
      data: suppliers.map((s) => ({ ...s, outstandingBalance: Number(s.outstandingBalance) })),
    });
  })
);

const SupplierSchema = z.object({
  name: z.string().trim().min(1).max(120),
  contactPerson: z.string().max(100).default(''),
  phone: z.string().trim().max(25).default(''),
  email: z.string().trim().max(150).default(''),
  gstin: z.string().trim().max(20).default(''),
  address: z.string().max(400).default(''),
  stateCode: z.string().max(4).default('33'),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(30),
});

partiesRouter.post(
  '/suppliers',
  requirePermission('suppliers.manage'),
  asyncHandler(async (req, res) => {
    const data = SupplierSchema.parse(req.body);
    const count = await prisma.supplier.count({ where: { tenantId: req.auth!.tenantId! } });
    const code = `SUP-${String(count + 1).padStart(4, '0')}`;
    const supplier = await prisma.supplier.create({ data: { ...data, tenantId: req.auth!.tenantId!, code } });
    res.status(201).json({ success: true, data: supplier });
  })
);

partiesRouter.put(
  '/suppliers/:id',
  requirePermission('suppliers.manage'),
  asyncHandler(async (req, res) => {
    const data = SupplierSchema.partial().parse(req.body);
    const existing = await prisma.supplier.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    const updated = await prisma.supplier.update({ where: { id: existing.id }, data });
    res.json({ success: true, data: updated });
  })
);

partiesRouter.post(
  '/suppliers/:id/payments',
  requirePermission('suppliers.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      branchId: z.string().optional(),
      goodsReceiptId: z.string().optional().nullable(),
      amount: z.coerce.number().positive(),
      method: z.string().trim().min(1).max(30).default('BANK_TRANSFER'),
      reference: z.string().max(100).default(''),
      notes: z.string().max(300).default(''),
    }).parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const supplier = await prisma.supplier.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!supplier) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');

    const payment = await prisma.$transaction(async (tx) => {
      const rec = await tx.supplierPayment.create({
        data: {
          branchId,
          supplierId: supplier.id,
          goodsReceiptId: parsed.goodsReceiptId || null,
          amount: parsed.amount,
          method: parsed.method,
          reference: parsed.reference,
          notes: parsed.notes,
          paidById: req.auth!.userId,
        },
      });
      await tx.supplier.update({
        where: { id: supplier.id },
        data: { outstandingBalance: { decrement: parsed.amount } },
      });
      if (parsed.goodsReceiptId) {
        const grn = await tx.goodsReceipt.findFirst({ where: { id: parsed.goodsReceiptId, branchId } });
        if (grn) {
          const nextPaid = new Decimal(grn.amountPaid).add(parsed.amount);
          const status = nextPaid.gte(new Decimal(grn.grandTotal)) ? 'PAID' : 'PARTIAL';
          await tx.goodsReceipt.update({
            where: { id: grn.id },
            data: { amountPaid: nextPaid.toFixed(2), paymentStatus: status },
          });
        }
      }
      return rec;
    });

    await recordAudit({ req, branchId, userId: req.auth!.userId, action: 'SUPPLIER_PAYMENT', entityType: 'Supplier', entityId: req.params.id, after: parsed });
    res.status(201).json({ success: true, data: payment });
  })
);

// ---- Purchase Orders ----
partiesRouter.get(
  '/purchase-orders',
  requirePermission('purchases.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const pos = await prisma.purchaseOrder.findMany({
      where: branchId ? { branchId } : {},
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: {
        supplier: { select: { name: true, code: true } },
        branch: { select: { code: true, name: true } },
        items: { include: { product: { select: { name: true, sku: true } } } },
      },
    });
    res.json({
      success: true,
      data: pos.map((po) => ({
        ...po,
        subtotal: Number(po.subtotal),
        taxTotal: Number(po.taxTotal),
        grandTotal: Number(po.grandTotal),
      })),
    });
  })
);

partiesRouter.post(
  '/purchase-orders',
  requirePermission('purchases.create'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      branchId: z.string().optional(),
      supplierId: z.string().min(1),
      expectedDate: z.string().optional().nullable(),
      notes: z.string().max(400).default(''),
      items: z.array(z.object({
        productId: z.string().min(1),
        variantId: z.string().optional().nullable(),
        orderedQty: z.coerce.number().positive(),
        unitCost: z.coerce.number().min(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
      })).min(1),
    });
    const parsed = schema.parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw new AppError(404, 'Branch not found.', 'NOT_FOUND');
    const supplier = await prisma.supplier.findFirst({ where: { id: parsed.supplierId, tenantId: req.auth!.tenantId! } });
    if (!supplier) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    const poProductIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
    const poProductCount = await prisma.product.count({ where: { id: { in: poProductIds }, tenantId: req.auth!.tenantId! } });
    if (poProductCount !== poProductIds.length) throw new AppError(400, 'One or more selected products do not belong to your business.', 'INVALID_PRODUCT');

    let subtotal = new Decimal(0);
    let taxTotal = new Decimal(0);
    const itemsCalc = parsed.items.map((i) => {
      const sub = new Decimal(i.orderedQty).mul(i.unitCost).toDecimalPlaces(2);
      const tax = sub.mul(i.gstRate).div(100).toDecimalPlaces(2);
      subtotal = subtotal.add(sub);
      taxTotal = taxTotal.add(tax);
      return { ...i, variantId: i.variantId || null, taxAmount: tax.toFixed(2), lineTotal: sub.add(tax).toFixed(2) };
    });

    const po = await prisma.$transaction(async (tx) => {
      const poNumber = await nextDocumentNumber(tx, branchId, branch.code, 'PO');
      return tx.purchaseOrder.create({
        data: {
          poNumber,
          branchId,
          supplierId: parsed.supplierId,
          status: 'ORDERED',
          expectedDate: parsed.expectedDate ? new Date(parsed.expectedDate) : null,
          subtotal: subtotal.toFixed(2),
          taxTotal: taxTotal.toFixed(2),
          grandTotal: subtotal.add(taxTotal).toFixed(2),
          notes: parsed.notes,
          createdById: req.auth!.userId,
          items: { create: itemsCalc },
        },
        include: { items: true, supplier: true },
      });
    });

    res.status(201).json({ success: true, data: po });
  })
);

// ---- Goods Receipts (GRN — receives stock atomically & tracks batches/expiry) ----
partiesRouter.get(
  '/goods-receipts',
  requirePermission('purchases.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const grns = await prisma.goodsReceipt.findMany({
      where: branchId ? { branchId } : {},
      orderBy: { receivedAt: 'desc' },
      take: 100,
      include: {
        supplier: { select: { name: true, code: true } },
        branch: { select: { code: true, name: true } },
        receivedBy: { select: { name: true } },
        items: { include: { product: { select: { name: true, sku: true } } } },
      },
    });
    res.json({ success: true, data: grns });
  })
);

partiesRouter.post(
  '/goods-receipts',
  requirePermission('purchases.create'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      branchId: z.string().optional(),
      purchaseOrderId: z.string().optional().nullable(),
      supplierId: z.string().min(1),
      invoiceRef: z.string().max(80).default(''),
      amountPaid: z.coerce.number().min(0).default(0),
      notes: z.string().max(400).default(''),
      items: z.array(z.object({
        productId: z.string().min(1),
        variantId: z.string().optional().nullable(),
        batchNumber: z.string().max(60).optional().nullable(),
        expiryDate: z.string().optional().nullable(),
        qtyReceived: z.coerce.number().positive(),
        unitCost: z.coerce.number().min(0),
        mrp: z.coerce.number().min(0).default(0),
        gstRate: z.coerce.number().min(0).max(100).default(0),
      })).min(1),
    });
    const parsed = schema.parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const branch = await prisma.branch.findUnique({ where: { id: branchId } });
    if (!branch) throw new AppError(404, 'Branch not found.', 'NOT_FOUND');
    const grnSupplier = await prisma.supplier.findFirst({ where: { id: parsed.supplierId, tenantId: req.auth!.tenantId! } });
    if (!grnSupplier) throw new AppError(404, 'Supplier not found.', 'NOT_FOUND');
    const grnProductIds = Array.from(new Set(parsed.items.map((i) => i.productId)));
    const grnProductCount = await prisma.product.count({ where: { id: { in: grnProductIds }, tenantId: req.auth!.tenantId! } });
    if (grnProductCount !== grnProductIds.length) throw new AppError(400, 'One or more selected products do not belong to your business.', 'INVALID_PRODUCT');

    const grn = await prisma.$transaction(async (tx) => {
      const grnNumber = await nextDocumentNumber(tx, branchId, branch.code, 'GRN');
      let subtotal = new Decimal(0);
      let taxTotal = new Decimal(0);

      const lineRows = parsed.items.map((i) => {
        const sub = new Decimal(i.qtyReceived).mul(i.unitCost).toDecimalPlaces(2);
        const tax = sub.mul(i.gstRate).div(100).toDecimalPlaces(2);
        subtotal = subtotal.add(sub);
        taxTotal = taxTotal.add(tax);
        return {
          productId: i.productId,
          variantId: i.variantId || null,
          batchNumber: i.batchNumber || null,
          expiryDate: i.expiryDate ? new Date(i.expiryDate) : null,
          qtyReceived: i.qtyReceived,
          unitCost: i.unitCost,
          mrp: i.mrp,
          gstRate: i.gstRate,
          taxAmount: tax.toFixed(2),
          lineTotal: sub.add(tax).toFixed(2),
        };
      });

      const grandTotal = subtotal.add(taxTotal);
      const paid = new Decimal(parsed.amountPaid);
      const balanceDue = Decimal.max(0, grandTotal.sub(paid));
      const paymentStatus = paid.gte(grandTotal) ? 'PAID' : paid.gt(0) ? 'PARTIAL' : 'UNPAID';

      const created = await tx.goodsReceipt.create({
        data: {
          grnNumber,
          purchaseOrderId: parsed.purchaseOrderId || null,
          branchId,
          supplierId: parsed.supplierId,
          invoiceRef: parsed.invoiceRef,
          subtotal: subtotal.toFixed(2),
          taxTotal: taxTotal.toFixed(2),
          grandTotal: grandTotal.toFixed(2),
          amountPaid: paid.toFixed(2),
          paymentStatus,
          notes: parsed.notes,
          receivedById: req.auth!.userId,
          items: { create: lineRows },
        },
        include: { items: true },
      });

      for (const item of lineRows) {
        let batchId: string | null = null;
        if (item.batchNumber) {
          const existingBatch = await tx.productBatch.findFirst({
            where: { branchId, productId: item.productId, variantId: item.variantId, batchNumber: item.batchNumber },
          });
          if (existingBatch) {
            batchId = existingBatch.id;
          } else {
            const newBatch = await tx.productBatch.create({
              data: {
                branchId,
                productId: item.productId,
                variantId: item.variantId,
                batchNumber: item.batchNumber,
                expiryDate: item.expiryDate,
                purchasePrice: item.unitCost,
                mrp: item.mrp || item.unitCost,
                qtyOnHand: 0,
              },
            });
            batchId = newBatch.id;
          }
        }

        await applyAtomicStockChange({
          tx,
          branchId,
          productId: item.productId,
          variantId: item.variantId,
          batchId,
          qtyDelta: item.qtyReceived,
          type: 'PURCHASE_GRN',
          unitCost: item.unitCost,
          referenceType: 'GRN',
          referenceId: grnNumber,
          reason: `Stock received from supplier (${parsed.invoiceRef || grnNumber})`,
          performedById: req.auth!.userId,
        });
      }

      if (balanceDue.gt(0)) {
        await tx.supplier.update({
          where: { id: parsed.supplierId },
          data: { outstandingBalance: { increment: balanceDue.toFixed(2) } },
        });
      }

      if (parsed.purchaseOrderId) {
        await tx.purchaseOrder.update({
          where: { id: parsed.purchaseOrderId },
          data: { status: 'RECEIVED' },
        });
      }

      return created;
    });

    await recordAudit({ req, branchId, userId: req.auth!.userId, action: 'GRN_RECEIVED', entityType: 'GoodsReceipt', entityId: grn.id, after: { grnNumber: grn.grnNumber } });
    res.status(201).json({ success: true, data: grn });
  })
);

// ---- Business Expenses ----
partiesRouter.get(
  '/expenses',
  requirePermission('expenses.manage'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const expenses = await prisma.expense.findMany({
      where: branchId ? { branchId } : {},
      orderBy: { expenseDate: 'desc' },
      take: 100,
      include: { branch: { select: { code: true, name: true } }, recordedBy: { select: { name: true } } },
    });
    res.json({ success: true, data: expenses.map((e) => ({ ...e, amount: Number(e.amount) })) });
  })
);

partiesRouter.post(
  '/expenses',
  requirePermission('expenses.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      branchId: z.string().optional(),
      category: z.string().trim().min(1).max(60),
      description: z.string().trim().min(1).max(250),
      amount: z.coerce.number().positive(),
      paymentMethod: z.string().trim().default('CASH'),
      reference: z.string().max(80).default(''),
      expenseDate: z.string().optional(),
    }).parse(req.body);
    const branchId = resolveBranchId(req, parsed.branchId);
    const expense = await prisma.expense.create({
      data: {
        branchId,
        category: parsed.category,
        description: parsed.description,
        amount: parsed.amount,
        paymentMethod: parsed.paymentMethod,
        reference: parsed.reference,
        expenseDate: parsed.expenseDate ? new Date(parsed.expenseDate) : new Date(),
        recordedById: req.auth!.userId,
      },
    });
    res.status(201).json({ success: true, data: expense });
  })
);
