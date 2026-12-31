import { Router } from 'express';
import { Prisma } from '@prisma/client';
import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parse as parseCsv } from 'csv-parse/sync';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';
import bwipjs from 'bwip-js';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { env } from '../config/env.js';
import { asyncHandler, AppError } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveBranchId, resolveOptionalBranchFilter } from '../lib/branch.js';
import { applyAtomicStockChange } from '../lib/inventory.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import { recordAudit } from '../lib/audit.js';
import { sanitizeCsvCell } from '../lib/crypto.js';

export const productsRouter = Router();
productsRouter.use(requireAuth, requireTenantDataAccess);

const ALLOWED_IMG = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const imgUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      if (!fs.existsSync(env.UPLOAD_ABS_DIR)) fs.mkdirSync(env.UPLOAD_ABS_DIR, { recursive: true });
      cb(null, env.UPLOAD_ABS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `prod-${crypto.randomUUID()}${ALLOWED_IMG.has(ext) ? ext : '.png'}`);
    },
  }),
  limits: { fileSize: env.MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.mimetype) || !ALLOWED_IMG.has(ext)) {
      cb(new AppError(400, 'Only PNG, JPG, or WebP images are allowed.', 'INVALID_FILE_TYPE'));
      return;
    }
    cb(null, true);
  },
});

const memoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_BYTES },
});

const ProductSchema = z.object({
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().min(1).max(60),
  barcode: z.string().trim().max(60).optional().nullable(),
  hsnCode: z.string().trim().max(20).default(''),
  categoryId: z.string().optional().nullable(),
  subcategoryId: z.string().optional().nullable(),
  brandId: z.string().optional().nullable(),
  unitId: z.string().min(1),
  imageUrl: z.string().max(500).optional().nullable(),
  description: z.string().max(1000).default(''),
  purchasePrice: z.coerce.number().min(0).max(99999999),
  sellingPrice: z.coerce.number().min(0).max(99999999),
  mrp: z.coerce.number().min(0).max(99999999),
  wholesalePrice: z.coerce.number().min(0).max(99999999).default(0),
  gstRate: z.coerce.number().min(0).max(100).default(0),
  taxInclusive: z.boolean().default(true),
  minStockLevel: z.coerce.number().min(0).default(5),
  reorderLevel: z.coerce.number().min(0).default(10),
  isFrequentlySold: z.boolean().default(false),
  isActive: z.boolean().default(true),
  openingStock: z.coerce.number().min(0).optional(),
  newStockQty: z.coerce.number().min(0).optional(),
  stockReason: z.string().max(300).optional(),
});

// ---- Catalog Meta: Categories, Brands, Units (Tenant-Scoped) ----
productsRouter.get(
  '/meta',
  requirePermission('products.view'),
  asyncHandler(async (req, res) => {
    const tid = req.auth!.tenantId!;
    const [categories, brands, units] = await Promise.all([
      prisma.category.findMany({ where: { tenantId: tid }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      prisma.brand.findMany({ where: { tenantId: tid }, orderBy: { name: 'asc' } }),
      prisma.unit.findMany({ where: { isActive: true }, orderBy: { name: 'asc' } }),
    ]);
    res.json({ success: true, data: { categories, brands, units } });
  })
);

productsRouter.post(
  '/categories',
  requirePermission('catalog.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({
      name: z.string().trim().min(1).max(100),
      parentId: z.string().optional().nullable(),
      description: z.string().max(300).default(''),
      sortOrder: z.coerce.number().int().default(0),
    }).parse(req.body);
    const slug = parsed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + crypto.randomBytes(2).toString('hex');
    const category = await prisma.category.create({ data: { ...parsed, tenantId: req.auth!.tenantId!, slug, parentId: parsed.parentId || null } });
    res.status(201).json({ success: true, data: category });
  })
);

productsRouter.post(
  '/brands',
  requirePermission('catalog.manage'),
  asyncHandler(async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(1).max(100), description: z.string().max(300).default('') }).parse(req.body);
    const brand = await prisma.brand.create({ data: { ...parsed, tenantId: req.auth!.tenantId! } });
    res.status(201).json({ success: true, data: brand });
  })
);

// ---- Real Barcode Generation (CODE128) ----
productsRouter.get(
  '/barcode/:code',
  requirePermission('products.view'),
  asyncHandler(async (req, res) => {
    const code = req.params.code.trim().slice(0, 48);
    if (!code || !/^[A-Za-z0-9\-_]+$/.test(code)) {
      throw new AppError(400, 'Invalid barcode text.', 'INVALID_BARCODE');
    }
    const png = await bwipjs.toBuffer({
      bcid: 'code128',
      text: code,
      scale: 3,
      height: 12,
      includetext: true,
      textxalign: 'center',
    });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(png);
  })
);

// ---- Fast POS Lookup (exact barcode/SKU first, then fuzzy) ----
productsRouter.get(
  '/lookup',
  requirePermission('products.view'),
  asyncHandler(async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const branchId = resolveBranchId(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    if (!q) {
      res.json({ success: true, data: [] });
      return;
    }

    const products = await prisma.product.findMany({
      where: {
        tenantId: req.auth!.tenantId!,
        isActive: true,
        OR: [
          { barcode: q },
          { sku: { equals: q, mode: 'insensitive' } },
          { name: { contains: q, mode: 'insensitive' } },
          { sku: { contains: q, mode: 'insensitive' } },
          { barcode: { contains: q, mode: 'insensitive' } },
          { variants: { some: { isActive: true, OR: [{ barcode: q }, { sku: { equals: q, mode: 'insensitive' } }] } } },
        ],
      },
      take: 20,
      include: {
        unit: true,
        category: { select: { id: true, name: true } },
        brand: { select: { id: true, name: true } },
        variants: { where: { isActive: true } },
        inventories: { where: { branchId } },
      },
    });

    const mapped = products.map((p) => {
      const baseInv = p.inventories.find((i) => i.variantId === null);
      return {
        id: p.id,
        name: p.name,
        sku: p.sku,
        barcode: p.barcode,
        hsnCode: p.hsnCode,
        imageUrl: p.imageUrl,
        unit: p.unit,
        category: p.category,
        brand: p.brand,
        sellingPrice: Number(p.sellingPrice),
        mrp: Number(p.mrp),
        wholesalePrice: Number(p.wholesalePrice || p.sellingPrice),
        purchasePrice: Number(p.purchasePrice),
        gstRate: Number(p.gstRate),
        taxInclusive: p.taxInclusive,
        isFrequentlySold: p.isFrequentlySold,
        stockOnHand: baseInv ? Number(baseInv.qtyOnHand) : 0,
        exactMatch: p.barcode === q || p.sku.toLowerCase() === q.toLowerCase(),
        variants: p.variants.map((v) => {
          const vi = p.inventories.find((i) => i.variantId === v.id);
          return {
            id: v.id,
            name: v.name,
            sku: v.sku,
            barcode: v.barcode,
            sellingPrice: Number(v.sellingPrice),
            mrp: Number(v.mrp),
            wholesalePrice: Number(v.wholesalePrice || v.sellingPrice),
            stockOnHand: vi ? Number(vi.qtyOnHand) : 0,
            exactMatch: v.barcode === q || v.sku.toLowerCase() === q.toLowerCase(),
          };
        }),
      };
    });

    mapped.sort((a, b) => Number(b.exactMatch) - Number(a.exactMatch));
    res.json({ success: true, data: mapped });
  })
);

// ---- Bulk Export CSV / Excel ----
productsRouter.get(
  '/export',
  requirePermission('products.import_export'),
  requireFeature('data_export'),
  asyncHandler(async (req, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const products = await prisma.product.findMany({
      where: { tenantId: req.auth!.tenantId! },
      orderBy: { name: 'asc' },
      include: {
        category: true,
        brand: true,
        unit: true,
        inventories: branchId ? { where: { branchId, variantId: null } } : { where: { variantId: null } },
      },
    });

    const rows = products.map((p) => {
      const stock = p.inventories.reduce((acc, i) => acc + Number(i.qtyOnHand), 0);
      return {
        SKU: sanitizeCsvCell(p.sku),
        Barcode: sanitizeCsvCell(p.barcode ?? ''),
        Name: sanitizeCsvCell(p.name),
        Category: sanitizeCsvCell(p.category?.name ?? ''),
        Brand: sanitizeCsvCell(p.brand?.name ?? ''),
        Unit: sanitizeCsvCell(p.unit.code),
        HSN: sanitizeCsvCell(p.hsnCode),
        PurchasePrice: Number(p.purchasePrice).toFixed(2),
        SellingPrice: Number(p.sellingPrice).toFixed(2),
        MRP: Number(p.mrp).toFixed(2),
        WholesalePrice: Number(p.wholesalePrice).toFixed(2),
        GSTRate: Number(p.gstRate).toFixed(2),
        TaxInclusive: p.taxInclusive ? 'YES' : 'NO',
        MinStock: Number(p.minStockLevel),
        ReorderLevel: Number(p.reorderLevel),
        StockOnHand: stock,
        Status: p.isActive ? 'ACTIVE' : 'ARCHIVED',
      };
    });

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Products');
      ws.columns = Object.keys(rows[0] ?? { SKU: '' }).map((k) => ({ header: k, key: k, width: 18 }));
      ws.addRows(rows);
      ws.getRow(1).font = { bold: true };
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="products-export.xlsx"');
      res.send(Buffer.from(buf));
      return;
    }

    const csv = stringifyCsv(rows, { header: true });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="products-export.csv"');
    res.send(csv);
  })
);

// ---- Bulk Import CSV / Excel ----
productsRouter.post(
  '/import',
  requirePermission('products.import_export'),
  requireFeature('bulk_import_export'),
  memoryUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Please upload a CSV or Excel (.xlsx) file.', 'FILE_REQUIRED');
    const ext = path.extname(req.file.originalname).toLowerCase();
    let records: Array<Record<string, unknown>> = [];

    if (ext === '.csv') {
      records = parseCsv(req.file.buffer.toString('utf8'), {
        columns: true,
        skip_empty_lines: true,
        trim: true,
      });
    } else if (ext === '.xlsx') {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(req.file.buffer as any);
      const ws = wb.worksheets[0];
      if (!ws) throw new AppError(400, 'Excel workbook has no worksheets.', 'EMPTY_WORKBOOK');
      const headers: string[] = [];
      ws.getRow(1).eachCell((cell, col) => {
        headers[col] = String(cell.value ?? '').trim();
      });
      ws.eachRow((row, rowIdx) => {
        if (rowIdx === 1) return;
        const obj: Record<string, unknown> = {};
        row.eachCell((cell, col) => {
          if (headers[col]) obj[headers[col]] = cell.value;
        });
        if (Object.keys(obj).length) records.push(obj);
      });
    } else {
      throw new AppError(400, 'Only .csv and .xlsx files are supported.', 'INVALID_FILE_TYPE');
    }

    const [units, categories, brands] = await Promise.all([
      prisma.unit.findMany(),
      prisma.category.findMany({ where: { tenantId: req.auth!.tenantId! } }),
      prisma.brand.findMany({ where: { tenantId: req.auth!.tenantId! } }),
    ]);
    const importEnt = req.auth!.tenantId ? await getTenantEntitlements(req.auth!.tenantId) : null;
    let currentProductCount = importEnt ? importEnt.usage.products : 0;
    const unitByCode = new Map(units.map((u) => [u.code.toUpperCase(), u.id]));
    const defaultUnitId = unitByCode.get('PCS') ?? units[0]?.id;
    const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    const brandByName = new Map(brands.map((b) => [b.name.toLowerCase(), b.id]));
    const branchId = req.auth!.activeBranchId || req.auth!.branchId;

    let imported = 0;
    const errors: Array<{ row: number; sku?: string; message: string }> = [];

    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const rowNum = i + 2;
      if (importEnt && importEnt.limits.maxProducts !== -1 && currentProductCount >= importEnt.limits.maxProducts) {
        errors.push({ row: rowNum, message: `Product limit reached (${importEnt.limits.maxProducts}) for ${importEnt.effectivePlanName} plan.` });
        continue;
      }
      const sku = String(r.SKU ?? r.sku ?? '').trim();
      const name = String(r.Name ?? r.name ?? '').trim();
      const barcode = String(r.Barcode ?? r.barcode ?? '').trim() || null;

      if (!sku || !name) {
        errors.push({ row: rowNum, sku, message: 'SKU and Name are required.' });
        continue;
      }

      try {
        const dup = await prisma.product.findFirst({
          where: {
            tenantId: req.auth!.tenantId!,
            OR: [{ sku }, ...(barcode ? [{ barcode }] : [])],
          },
        });
        if (dup) {
          errors.push({ row: rowNum, sku, message: `Duplicate SKU or barcode (${sku}${barcode ? ` / ${barcode}` : ''}).` });
          continue;
        }

        const unitCode = String(r.Unit ?? r.unit ?? 'PCS').trim().toUpperCase();
        const unitId = unitByCode.get(unitCode) ?? defaultUnitId;
        if (!unitId) {
          errors.push({ row: rowNum, sku, message: 'No valid unit configured.' });
          continue;
        }

        const catName = String(r.Category ?? r.category ?? '').trim().toLowerCase();
        const brandName = String(r.Brand ?? r.brand ?? '').trim().toLowerCase();
        const opening = Number(r.OpeningStock ?? r.StockOnHand ?? 0) || 0;

        await prisma.$transaction(async (tx) => {
          const product = await tx.product.create({
            data: {
              tenantId: req.auth!.tenantId!,
              sku,
              barcode,
              name,
              categoryId: catByName.get(catName) ?? null,
              brandId: brandByName.get(brandName) ?? null,
              unitId,
              hsnCode: String(r.HSN ?? r.hsnCode ?? '').trim(),
              purchasePrice: Number(r.PurchasePrice ?? r.purchasePrice ?? 0) || 0,
              sellingPrice: Number(r.SellingPrice ?? r.sellingPrice ?? 0) || 0,
              mrp: Number(r.MRP ?? r.mrp ?? r.SellingPrice ?? 0) || 0,
              wholesalePrice: Number(r.WholesalePrice ?? r.wholesalePrice ?? 0) || 0,
              gstRate: Number(r.GSTRate ?? r.gstRate ?? 0) || 0,
              taxInclusive: String(r.TaxInclusive ?? 'YES').toUpperCase() !== 'NO',
              minStockLevel: Number(r.MinStock ?? 5) || 5,
              reorderLevel: Number(r.ReorderLevel ?? 10) || 10,
            },
          });

          if (opening > 0 && branchId) {
            await applyAtomicStockChange({
              tx,
              branchId,
              productId: product.id,
              qtyDelta: opening,
              type: 'OPENING',
              unitCost: Number(product.purchasePrice),
              referenceType: 'IMPORT',
              referenceId: req.file!.originalname,
              reason: 'Opening stock via bulk import',
              performedById: req.auth!.userId,
            });
          }
        });
        imported++;
        currentProductCount++;
      } catch (e: any) {
        errors.push({ row: rowNum, sku, message: e?.message ?? 'Failed to import row.' });
      }
    }

    await recordAudit({
      req,
      branchId,
      userId: req.auth!.userId,
      action: 'PRODUCTS_BULK_IMPORTED',
      entityType: 'Product',
      entityId: req.file.originalname,
      after: { imported, failed: errors.length },
    });

    res.json({ success: true, data: { totalRows: records.length, imported, failed: errors.length, errors } });
  })
);

// ---- List Products with Pagination, Filters, Sorting ----
productsRouter.get(
  '/',
  requirePermission('products.view'),
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' && req.query.categoryId ? req.query.categoryId : undefined;
    const brandId = typeof req.query.brandId === 'string' && req.query.brandId ? req.query.brandId : undefined;
    const status = typeof req.query.status === 'string' ? req.query.status : 'active';
    const frequentOnly = req.query.frequent === 'true';
    const sortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'name';
    const sortDir = req.query.sortDir === 'desc' ? 'desc' : 'asc';
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);

    const allowedSorts: Record<string, Prisma.ProductOrderByWithRelationInput> = {
      name: { name: sortDir },
      sku: { sku: sortDir },
      sellingPrice: { sellingPrice: sortDir },
      gstRate: { gstRate: sortDir },
      updatedAt: { updatedAt: sortDir },
    };

    const where: Prisma.ProductWhereInput = {
      tenantId: req.auth!.tenantId!,
      ...(status === 'active' ? { isActive: true } : status === 'archived' ? { isActive: false } : {}),
      ...(categoryId ? { OR: [{ categoryId }, { subcategoryId: categoryId }] } : {}),
      ...(brandId ? { brandId } : {}),
      ...(frequentOnly ? { isFrequentlySold: true } : {}),
      ...(q
        ? {
            AND: [
              {
                OR: [
                  { name: { contains: q, mode: 'insensitive' } },
                  { sku: { contains: q, mode: 'insensitive' } },
                  { barcode: { contains: q, mode: 'insensitive' } },
                  { hsnCode: { contains: q, mode: 'insensitive' } },
                ],
              },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.product.findMany({
        where,
        orderBy: allowedSorts[sortBy] ?? { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          unit: { select: { id: true, code: true, name: true, allowDecimalQty: true } },
          category: { select: { id: true, name: true } },
          subcategory: { select: { id: true, name: true } },
          brand: { select: { id: true, name: true } },
          variants: { where: { isActive: true } },
          inventories: branchId ? { where: { branchId } } : true,
        },
      }),
      prisma.product.count({ where }),
    ]);

    const mapped = items.map((p) => {
      const baseStock = p.inventories
        .filter((i) => i.variantId === null)
        .reduce((acc, i) => acc + Number(i.qtyOnHand), 0);
      return {
        ...p,
        purchasePrice: Number(p.purchasePrice),
        sellingPrice: Number(p.sellingPrice),
        mrp: Number(p.mrp),
        wholesalePrice: Number(p.wholesalePrice),
        gstRate: Number(p.gstRate),
        minStockLevel: Number(p.minStockLevel),
        reorderLevel: Number(p.reorderLevel),
        stockOnHand: baseStock,
        isLowStock: baseStock <= Number(p.reorderLevel),
        variants: p.variants.map((v) => ({
          ...v,
          purchasePrice: Number(v.purchasePrice),
          sellingPrice: Number(v.sellingPrice),
          mrp: Number(v.mrp),
          wholesalePrice: Number(v.wholesalePrice),
          stockOnHand: p.inventories
            .filter((i) => i.variantId === v.id)
            .reduce((acc, i) => acc + Number(i.qtyOnHand), 0),
        })),
        inventories: undefined,
      };
    });

    res.json({
      success: true,
      data: {
        items: mapped,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    });
  })
);

// ---- Product Image Upload ----
productsRouter.post(
  '/upload-image',
  requirePermission('products.create'),
  imgUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw new AppError(400, 'Image file required.', 'FILE_REQUIRED');
    res.status(201).json({ success: true, data: { imageUrl: `/uploads/${req.file.filename}` } });
  })
);

// ---- Single Product Details + Stock Movement History ----
productsRouter.get(
  '/:id',
  requirePermission('products.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, tenantId: req.auth!.tenantId! },
      include: {
        unit: true,
        category: true,
        subcategory: true,
        brand: true,
        variants: { where: { isActive: true } },
        inventories: branchId ? { where: { branchId } } : true,
        stockMovements: {
          where: branchId ? { branchId } : undefined,
          orderBy: { createdAt: 'desc' },
          take: 30,
          include: { performedBy: { select: { name: true } }, branch: { select: { code: true, name: true } } },
        },
      },
    });
    if (!product) throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    const stockOnHand = product.inventories.filter((i) => i.variantId === null).reduce((acc, i) => acc + Number(i.qtyOnHand), 0);
    res.json({
      success: true,
      data: {
        ...product,
        purchasePrice: Number(product.purchasePrice),
        sellingPrice: Number(product.sellingPrice),
        mrp: Number(product.mrp),
        wholesalePrice: Number(product.wholesalePrice),
        gstRate: Number(product.gstRate),
        minStockLevel: Number(product.minStockLevel),
        reorderLevel: Number(product.reorderLevel),
        stockOnHand,
        stockMovements: product.stockMovements.map((m) => ({
          ...m,
          qtyDelta: Number(m.qtyDelta),
          balanceBefore: Number(m.balanceBefore),
          balanceAfter: Number(m.balanceAfter),
          unitCost: Number(m.unitCost),
        })),
      },
    });
  })
);

// ---- Create Product ----
productsRouter.post(
  '/',
  requirePermission('products.create'),
  asyncHandler(async (req, res) => {
    const data = ProductSchema.parse(req.body);
    const barcode = data.barcode?.trim() || null;

    // Enforce product limit per subscription plan
    if (req.auth!.tenantId) {
      const ent = await getTenantEntitlements(req.auth!.tenantId);
      if (ent.limits.maxProducts !== -1 && ent.usage.products >= ent.limits.maxProducts) {
        throw new AppError(
          402,
          `Product limit reached (${ent.limits.maxProducts}) for your ${ent.effectivePlanName} plan. Upgrade to Silver (2,000) or Gold (Unlimited) to add more products.`,
          'PLAN_LIMIT_REACHED'
        );
      }
    }

    // Explicit tenant-scoped duplicate validation for clear messages
    const existing = await prisma.product.findFirst({
      where: {
        tenantId: req.auth!.tenantId!,
        OR: [
          { sku: { equals: data.sku, mode: 'insensitive' } },
          ...(barcode ? [{ barcode }] : []),
        ],
      },
    });
    if (existing) {
      throw new AppError(
        409,
        existing.sku.toLowerCase() === data.sku.toLowerCase()
          ? `SKU "${data.sku}" is already in use.`
          : `Barcode "${barcode}" is already assigned to "${existing.name}".`,
        'DUPLICATE_PRODUCT'
      );
    }

    const openingStock = data.openingStock ?? 0;
    const branchId = req.auth!.activeBranchId || req.auth!.branchId;

    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          tenantId: req.auth!.tenantId!,
          name: data.name,
          sku: data.sku.toUpperCase(),
          barcode,
          hsnCode: data.hsnCode,
          categoryId: data.categoryId || null,
          subcategoryId: data.subcategoryId || null,
          brandId: data.brandId || null,
          unitId: data.unitId,
          imageUrl: data.imageUrl || null,
          description: data.description,
          purchasePrice: data.purchasePrice,
          sellingPrice: data.sellingPrice,
          mrp: data.mrp,
          wholesalePrice: data.wholesalePrice,
          gstRate: data.gstRate,
          taxInclusive: data.taxInclusive,
          minStockLevel: data.minStockLevel,
          reorderLevel: data.reorderLevel,
          isFrequentlySold: data.isFrequentlySold,
        },
        include: { unit: true, category: true, brand: true },
      });

      if (openingStock > 0 && branchId) {
        await applyAtomicStockChange({
          tx,
          branchId,
          productId: created.id,
          qtyDelta: openingStock,
          type: 'OPENING',
          unitCost: data.purchasePrice,
          referenceType: 'PRODUCT_CREATE',
          referenceId: created.id,
          reason: 'Opening stock entered during product creation',
          performedById: req.auth!.userId,
        });
      }
      return created;
    });

    await recordAudit({ req, branchId, userId: req.auth!.userId, action: 'PRODUCT_CREATED', entityType: 'Product', entityId: product.id, after: data });
    res.status(201).json({ success: true, data: product });
  })
);

// ---- Update Product ----
productsRouter.put(
  '/:id',
  requirePermission('products.edit'),
  asyncHandler(async (req, res) => {
    const data = ProductSchema.partial().parse(req.body);
    const existing = await prisma.product.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!existing) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

    const nextSku = data.sku ? data.sku.toUpperCase() : undefined;
    const nextBarcode = data.barcode !== undefined ? (data.barcode?.trim() || null) : undefined;

    if (nextSku || nextBarcode) {
      const conflict = await prisma.product.findFirst({
        where: {
          tenantId: req.auth!.tenantId!,
          id: { not: existing.id },
          OR: [
            ...(nextSku ? [{ sku: { equals: nextSku, mode: 'insensitive' as const } }] : []),
            ...(nextBarcode ? [{ barcode: nextBarcode }] : []),
          ],
        },
      });
      if (conflict) {
        throw new AppError(409, 'Another product already uses that SKU or barcode.', 'DUPLICATE_PRODUCT');
      }
    }

    const { openingStock: _ignored, newStockQty, stockReason, ...updateData } = data;
    const branchId = req.auth!.activeBranchId || req.auth!.branchId;
    const updated = await prisma.$transaction(async (tx) => {
      const p = await tx.product.update({
        where: { id: existing.id },
        data: {
          ...updateData,
          ...(nextSku !== undefined ? { sku: nextSku } : {}),
          ...(nextBarcode !== undefined ? { barcode: nextBarcode } : {}),
        },
        include: { unit: true, category: true, brand: true },
      });
      // Optional atomic stock update during edit (always creates tracked StockMovement!)
      if (typeof newStockQty === 'number' && Number.isFinite(newStockQty) && branchId) {
        const curInv = await tx.branchInventory.findUnique({ where: { stockKey: `${branchId}::${p.id}::BASE` } });
        const curQty = curInv ? Number(curInv.qtyOnHand) : 0;
        const delta = Number((newStockQty - curQty).toFixed(3));
        if (delta !== 0) {
          await applyAtomicStockChange({
            tx,
            branchId,
            productId: p.id,
            qtyDelta: delta,
            type: delta > 0 ? 'ADJUSTMENT_ADD' : 'ADJUSTMENT_SUB',
            unitCost: Number(p.purchasePrice),
            referenceType: 'PRODUCT_EDIT',
            referenceId: p.id,
            reason: stockReason?.trim() || 'Stock updated from product edit',
            performedById: req.auth!.userId,
            allowNegative: false,
          });
        }
      }
      return p;
    });

    await recordAudit({ req, userId: req.auth!.userId, action: 'PRODUCT_UPDATED', entityType: 'Product', entityId: updated.id, before: existing, after: updated });
    res.json({ success: true, data: updated });
  })
);

// ---- Archive / Restore Product ----
productsRouter.post(
  '/:id/archive',
  requirePermission('products.archive'),
  asyncHandler(async (req, res) => {
    const prod = await prisma.product.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    const updated = await prisma.product.update({ where: { id: prod.id }, data: { isActive: false } });
    await recordAudit({ req, userId: req.auth!.userId, action: 'PRODUCT_ARCHIVED', entityType: 'Product', entityId: updated.id });
    res.json({ success: true, data: updated });
  })
);

productsRouter.post(
  '/:id/restore',
  requirePermission('products.archive'),
  asyncHandler(async (req, res) => {
    const prod = await prisma.product.findFirst({ where: { id: req.params.id, tenantId: req.auth!.tenantId! } });
    if (!prod) throw new AppError(404, 'Product not found.', 'NOT_FOUND');
    const updated = await prisma.product.update({ where: { id: prod.id }, data: { isActive: true } });
    await recordAudit({ req, userId: req.auth!.userId, action: 'PRODUCT_RESTORED', entityType: 'Product', entityId: updated.id });
    res.json({ success: true, data: updated });
  })
);

// ---- Safe Delete Product (deletes only if unreferenced, else archives to protect invoice history) ----
productsRouter.delete(
  '/:id',
  requirePermission('products.archive'),
  asyncHandler(async (req, res) => {
    const product = await prisma.product.findFirst({
      where: { id: req.params.id, tenantId: req.auth!.tenantId! },
      include: {
        _count: {
          select: { invoiceItems: true, returnItems: true, purchaseItems: true, receiptItems: true, transferItems: true, stockMovements: true },
        },
      },
    });
    if (!product) throw new AppError(404, 'Product not found.', 'NOT_FOUND');

    const hasHistory =
      product._count.invoiceItems > 0 ||
      product._count.returnItems > 0 ||
      product._count.purchaseItems > 0 ||
      product._count.receiptItems > 0 ||
      product._count.transferItems > 0 ||
      product._count.stockMovements > 0;

    if (hasHistory) {
      const archived = await prisma.product.update({ where: { id: product.id }, data: { isActive: false } });
      await recordAudit({ req, userId: req.auth!.userId, action: 'PRODUCT_ARCHIVED', entityType: 'Product', entityId: product.id, after: { reason: 'delete_requested_with_history' } });
      res.json({ success: true, data: { deleted: false, archived: true, product: archived, message: 'Product has transaction history so it was safely archived instead of permanently deleted.' } });
      return;
    }

    await prisma.$transaction([
      prisma.branchInventory.deleteMany({ where: { productId: product.id } }),
      prisma.productBatch.deleteMany({ where: { productId: product.id } }),
      prisma.product.delete({ where: { id: product.id } }),
    ]);
    await recordAudit({ req, userId: req.auth!.userId, action: 'PRODUCT_DELETED', entityType: 'Product', entityId: product.id, before: { sku: product.sku, name: product.name } });
    res.json({ success: true, data: { deleted: true, archived: false, message: 'Product deleted permanently.' } });
  })
);

// ---- Product Variants ----
productsRouter.post(
  '/:id/variants',
  requirePermission('products.edit'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      name: z.string().trim().min(1).max(100),
      sku: z.string().trim().min(1).max(60),
      barcode: z.string().trim().max(60).optional().nullable(),
      purchasePrice: z.coerce.number().min(0),
      sellingPrice: z.coerce.number().min(0),
      mrp: z.coerce.number().min(0),
      wholesalePrice: z.coerce.number().min(0).default(0),
      attributes: z.record(z.string(), z.string()).default({}),
    });
    const parsed = schema.parse(req.body);
    const variant = await prisma.productVariant.create({
      data: {
        productId: req.params.id,
        ...parsed,
        sku: parsed.sku.toUpperCase(),
        barcode: parsed.barcode || null,
      },
    });
    res.status(201).json({ success: true, data: variant });
  })
);
