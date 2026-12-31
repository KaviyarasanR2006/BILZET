import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission, requireTenantDataAccess } from '../middleware/auth.js';
import { resolveOptionalBranchFilter } from '../lib/branch.js';
import { sanitizeCsvCell } from '../lib/crypto.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireTenantDataAccess);

function parseDateRange(query: Record<string, unknown>) {
  const to = typeof query.to === 'string' && query.to
    ? new Date(`${query.to}T23:59:59.999Z`)
    : new Date();
  const from = typeof query.from === 'string' && query.from
    ? new Date(`${query.from}T00:00:00.000Z`)
    : new Date(Date.now() - 29 * 86400 * 1000);
  return { from, to };
}

// ============================================================================
// REAL-TIME DASHBOARD OVERVIEW (ZERO FAKE DATA)
// ============================================================================

reportsRouter.get(
  '/dashboard',
  requirePermission('dashboard.view'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(startOfToday.getFullYear(), startOfToday.getMonth(), 1);
    const sevenDaysAgo = new Date(startOfToday.getTime() - 6 * 86400 * 1000);
    const thirtyDaysOut = new Date(Date.now() + 30 * 86400 * 1000);

    const branchWhere = branchId ? { branchId } : {};

    const [
      todayAgg,
      monthAgg,
      totalInvoicesCount,
      totalProductsCount,
      totalCustomersCount,
      weekInvoices,
      paymentGroups,
      topItems,
      recentInvoices,
      recentTransactions,
      expiringCount,
      invRows,
      customerDueAgg,
      pendingInvoicesCount,
    ] = await Promise.all([
      prisma.invoice.aggregate({
        where: { ...branchWhere, createdAt: { gte: startOfToday } },
        _sum: { grandTotal: true, estimatedProfit: true, taxTotal: true },
        _count: { id: true },
      }),
      prisma.invoice.aggregate({
        where: { ...branchWhere, createdAt: { gte: startOfMonth } },
        _sum: { grandTotal: true, estimatedProfit: true, taxTotal: true },
        _count: { id: true },
      }),
      prisma.invoice.count({ where: branchWhere }),
      prisma.product.count({ where: { tenantId: req.auth!.tenantId!, isActive: true } }),
      prisma.customer.count({ where: { tenantId: req.auth!.tenantId!, isActive: true } }),
      prisma.invoice.findMany({
        where: { ...branchWhere, createdAt: { gte: sevenDaysAgo } },
        select: { createdAt: true, grandTotal: true, estimatedProfit: true },
      }),
      prisma.payment.groupBy({
        by: ['method'],
        where: { ...branchWhere, status: 'SUCCESS', createdAt: { gte: startOfMonth } },
        _sum: { amount: true },
      }),
      prisma.invoiceItem.groupBy({
        by: ['productId', 'productName'],
        where: { invoice: { ...branchWhere, createdAt: { gte: startOfMonth } } },
        _sum: { quantity: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: 'desc' } },
        take: 6,
      }),
      prisma.invoice.findMany({
        where: branchWhere,
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          invoiceNumber: true,
          grandTotal: true,
          paymentStatus: true,
          status: true,
          createdAt: true,
          customer: { select: { name: true } },
          cashier: { select: { name: true } },
        },
      }),
      prisma.payment.findMany({
        where: { ...branchWhere, status: 'SUCCESS' },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          method: true,
          amount: true,
          referenceNo: true,
          createdAt: true,
          invoice: { select: { invoiceNumber: true, customer: { select: { name: true } } } },
        },
      }),
      prisma.productBatch.count({
        where: { ...branchWhere, qtyOnHand: { gt: 0 }, expiryDate: { lte: thirtyDaysOut } },
      }),
      prisma.branchInventory.findMany({
        where: { ...branchWhere, product: { isActive: true } },
        select: {
          qtyOnHand: true,
          averageCost: true,
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              reorderLevel: true,
              purchasePrice: true,
              unit: { select: { code: true } },
            },
          },
        },
      }),
      prisma.customer.aggregate({
        where: { tenantId: req.auth!.tenantId!, isActive: true },
        _sum: { outstandingBalance: true },
      }),
      prisma.invoice.count({
        where: { ...branchWhere, paymentStatus: { in: ['PARTIAL', 'CREDIT', 'UNPAID'] } },
      }),
    ]);

    const lowStockProducts = invRows
      .filter((r) => Number(r.qtyOnHand) <= Number(r.product.reorderLevel))
      .sort((a, b) => Number(a.qtyOnHand) - Number(b.qtyOnHand))
      .slice(0, 8)
      .map((r) => ({
        productId: r.product.id,
        name: r.product.name,
        sku: r.product.sku,
        qtyOnHand: Number(r.qtyOnHand),
        reorderLevel: Number(r.product.reorderLevel),
        unitCode: r.product.unit.code,
      }));
    const lowStockCount = invRows.filter((r) => Number(r.qtyOnHand) <= Number(r.product.reorderLevel)).length;
    const totalStockUnits = invRows.reduce((acc, r) => acc + Math.max(0, Number(r.qtyOnHand)), 0);
    const inventoryValue = invRows.reduce((acc, r) => {
      const qty = Math.max(0, Number(r.qtyOnHand));
      const unitCost = Number(r.averageCost) || Number(r.product.purchasePrice);
      return acc + qty * unitCost;
    }, 0);

    // Group 7-day trend by YYYY-MM-DD
    const dayMap = new Map<string, { sales: Decimal; profit: Decimal; count: number }>();
    for (let i = 0; i < 7; i++) {
      const d = new Date(sevenDaysAgo.getTime() + i * 86400 * 1000);
      const key = d.toISOString().slice(0, 10);
      dayMap.set(key, { sales: new Decimal(0), profit: new Decimal(0), count: 0 });
    }
    for (const inv of weekInvoices) {
      const key = inv.createdAt.toISOString().slice(0, 10);
      const bucket = dayMap.get(key);
      if (bucket) {
        bucket.sales = bucket.sales.add(inv.grandTotal.toString());
        bucket.profit = bucket.profit.add(inv.estimatedProfit.toString());
        bucket.count += 1;
      }
    }

    res.json({
      success: true,
      data: {
        kpis: {
          todaySales: Number(todayAgg._sum.grandTotal ?? 0),
          todayInvoices: todayAgg._count.id,
          todayProfit: Number(todayAgg._sum.estimatedProfit ?? 0),
          todayTax: Number(todayAgg._sum.taxTotal ?? 0),
          monthlyRevenue: Number(monthAgg._sum.grandTotal ?? 0),
          monthlyProfit: Number(monthAgg._sum.estimatedProfit ?? 0),
          monthlyInvoices: monthAgg._count.id,
          totalInvoices: totalInvoicesCount,
          totalProducts: totalProductsCount,
          totalCustomers: totalCustomersCount,
          totalStockUnits: Number(totalStockUnits.toFixed(3)),
          inventoryValue: Number(inventoryValue.toFixed(2)),
          customerOutstanding: Number(customerDueAgg._sum.outstandingBalance ?? 0),
          pendingPayments: pendingInvoicesCount,
          lowStockCount,
          expiringSoonCount: expiringCount,
        },
        lastUpdatedAt: new Date().toISOString(),
        lowStockProducts,
        recentTransactions: recentTransactions.map((tx) => ({
          id: tx.id,
          method: tx.method,
          amount: Number(tx.amount),
          referenceNo: tx.referenceNo,
          invoiceNumber: tx.invoice.invoiceNumber,
          customerName: tx.invoice.customer?.name || 'Walk-in Customer',
          createdAt: tx.createdAt,
        })),
        salesTrend: Array.from(dayMap.entries()).map(([date, val]) => ({
          date,
          label: date.slice(5),
          sales: Number(val.sales.toFixed(2)),
          profit: Number(val.profit.toFixed(2)),
          invoices: val.count,
        })),
        paymentSplit: paymentGroups.map((p) => ({
          method: p.method,
          amount: Number(p._sum.amount ?? 0),
        })),
        topProducts: topItems.map((t) => ({
          productId: t.productId,
          productName: t.productName,
          qty: Number(t._sum.quantity ?? 0),
          revenue: Number(t._sum.lineTotal ?? 0),
        })),
        recentInvoices: recentInvoices.map((i) => ({ ...i, grandTotal: Number(i.grandTotal) })),
      },
    });
  })
);

// ============================================================================
// COMPREHENSIVE REPORTS ENDPOINT
// ============================================================================

reportsRouter.get(
  '/summary',
  requirePermission('reports.sales'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);
    const branchWhere = branchId ? { branchId } : {};
    const dateWhere = { createdAt: { gte: from, lte: to } };

    const [
      salesAgg,
      invoices,
      productWise,
      categoryItems,
      cashierWise,
      branchWise,
      gstLines,
      paymentSplit,
      returnsAgg,
      purchasesAgg,
      expensesAgg,
      counterSessions,
      supplierDues,
    ] = await Promise.all([
      prisma.invoice.aggregate({
        where: { ...branchWhere, ...dateWhere },
        _sum: {
          subtotal: true,
          itemDiscountTotal: true,
          billDiscountAmount: true,
          taxableAmount: true,
          cgstAmount: true,
          sgstAmount: true,
          igstAmount: true,
          taxTotal: true,
          grandTotal: true,
          estimatedCost: true,
          estimatedProfit: true,
        },
        _count: { id: true },
      }),
      prisma.invoice.findMany({
        where: { ...branchWhere, ...dateWhere },
        select: { createdAt: true, grandTotal: true, estimatedProfit: true, taxTotal: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.invoiceItem.groupBy({
        by: ['productId', 'productName', 'sku'],
        where: { invoice: { ...branchWhere, ...dateWhere } },
        _sum: { quantity: true, taxableAmount: true, taxAmount: true, lineTotal: true, discountAmount: true },
        orderBy: { _sum: { lineTotal: 'desc' } },
        take: 50,
      }),
      prisma.invoiceItem.findMany({
        where: { invoice: { ...branchWhere, ...dateWhere } },
        select: { lineTotal: true, quantity: true, product: { select: { category: { select: { name: true } } } } },
      }),
      prisma.invoice.groupBy({
        by: ['cashierId'],
        where: { ...branchWhere, ...dateWhere },
        _sum: { grandTotal: true, billDiscountAmount: true },
        _count: { id: true },
      }),
      prisma.invoice.groupBy({
        by: ['branchId'],
        where: dateWhere,
        _sum: { grandTotal: true, taxTotal: true, estimatedProfit: true },
        _count: { id: true },
      }),
      prisma.invoiceItem.groupBy({
        by: ['gstRate'],
        where: { invoice: { ...branchWhere, ...dateWhere } },
        _sum: { taxableAmount: true, cgstAmount: true, sgstAmount: true, igstAmount: true, taxAmount: true },
      }),
      prisma.payment.groupBy({
        by: ['method'],
        where: { ...branchWhere, status: 'SUCCESS', createdAt: { gte: from, lte: to } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.returnRecord.aggregate({
        where: { ...branchWhere, status: 'COMPLETED', createdAt: { gte: from, lte: to } },
        _sum: { totalRefundAmount: true, taxTotal: true },
        _count: { id: true },
      }),
      prisma.goodsReceipt.aggregate({
        where: { ...branchWhere, receivedAt: { gte: from, lte: to } },
        _sum: { grandTotal: true, taxTotal: true, amountPaid: true },
        _count: { id: true },
      }),
      prisma.expense.aggregate({
        where: { ...branchWhere, expenseDate: { gte: from, lte: to } },
        _sum: { amount: true },
        _count: { id: true },
      }),
      prisma.counterSession.findMany({
        where: { ...branchWhere, openedAt: { gte: from, lte: to } },
        orderBy: { openedAt: 'desc' },
        take: 30,
        include: { counter: { select: { name: true, code: true } }, user: { select: { name: true } } },
      }),
      prisma.supplier.findMany({
        where: { tenantId: req.auth!.tenantId!, outstandingBalance: { gt: 0 } },
        orderBy: { outstandingBalance: 'desc' },
        select: { id: true, code: true, name: true, phone: true, outstandingBalance: true },
      }),
    ]);

    const users = await prisma.user.findMany({ where: { tenantId: req.auth!.tenantId! }, select: { id: true, name: true } });
    const userNames = new Map(users.map((u) => [u.id, u.name]));
    const branches = await prisma.branch.findMany({ where: { tenantId: req.auth!.tenantId! }, select: { id: true, name: true, code: true } });
    const branchNames = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));

    // Daily breakdown
    const dailyMap = new Map<string, { sales: number; profit: number; tax: number; bills: number }>();
    for (const inv of invoices) {
      const k = inv.createdAt.toISOString().slice(0, 10);
      const cur = dailyMap.get(k) ?? { sales: 0, profit: 0, tax: 0, bills: 0 };
      cur.sales += Number(inv.grandTotal);
      cur.profit += Number(inv.estimatedProfit);
      cur.tax += Number(inv.taxTotal);
      cur.bills += 1;
      dailyMap.set(k, cur);
    }

    // Category aggregation
    const catAgg = new Map<string, { qty: number; revenue: number }>();
    for (const item of categoryItems) {
      const cName = item.product.category?.name ?? 'Uncategorized';
      const cur = catAgg.get(cName) ?? { qty: 0, revenue: 0 };
      cur.qty += Number(item.quantity);
      cur.revenue += Number(item.lineTotal);
      catAgg.set(cName, cur);
    }

    const totalSales = Number(salesAgg._sum.grandTotal ?? 0);
    const totalProfit = Number(salesAgg._sum.estimatedProfit ?? 0);
    const totalExpenses = Number(expensesAgg._sum.amount ?? 0);

    res.json({
      success: true,
      data: {
        range: { from: from.toISOString(), to: to.toISOString() },
        overview: {
          invoiceCount: salesAgg._count.id,
          subtotal: Number(salesAgg._sum.subtotal ?? 0),
          totalDiscounts: Number(salesAgg._sum.itemDiscountTotal ?? 0) + Number(salesAgg._sum.billDiscountAmount ?? 0),
          taxableAmount: Number(salesAgg._sum.taxableAmount ?? 0),
          cgst: Number(salesAgg._sum.cgstAmount ?? 0),
          sgst: Number(salesAgg._sum.sgstAmount ?? 0),
          igst: Number(salesAgg._sum.igstAmount ?? 0),
          totalTax: Number(salesAgg._sum.taxTotal ?? 0),
          totalSales,
          estimatedCost: Number(salesAgg._sum.estimatedCost ?? 0),
          estimatedGrossProfit: totalProfit,
          totalExpenses,
          estimatedNetProfit: Number((totalProfit - totalExpenses).toFixed(2)),
          grossMarginPct: totalSales > 0 ? Number(((totalProfit / totalSales) * 100).toFixed(2)) : 0,
          returnCount: returnsAgg._count.id,
          totalRefunds: Number(returnsAgg._sum.totalRefundAmount ?? 0),
          purchaseCount: purchasesAgg._count.id,
          totalPurchases: Number(purchasesAgg._sum.grandTotal ?? 0),
        },
        daily: Array.from(dailyMap.entries()).map(([date, v]) => ({ date, ...v })),
        productWise: productWise.map((p) => ({
          productId: p.productId,
          productName: p.productName,
          sku: p.sku,
          qty: Number(p._sum.quantity ?? 0),
          discount: Number(p._sum.discountAmount ?? 0),
          taxable: Number(p._sum.taxableAmount ?? 0),
          tax: Number(p._sum.taxAmount ?? 0),
          revenue: Number(p._sum.lineTotal ?? 0),
        })),
        categoryWise: Array.from(catAgg.entries())
          .map(([category, v]) => ({ category, ...v }))
          .sort((a, b) => b.revenue - a.revenue),
        cashierWise: cashierWise.map((c) => ({
          cashierId: c.cashierId,
          name: userNames.get(c.cashierId) ?? 'Unknown',
          bills: c._count.id,
          sales: Number(c._sum.grandTotal ?? 0),
          discounts: Number(c._sum.billDiscountAmount ?? 0),
        })),
        branchWise: branchWise.map((b) => ({
          branchId: b.branchId,
          name: branchNames.get(b.branchId) ?? b.branchId,
          bills: b._count.id,
          sales: Number(b._sum.grandTotal ?? 0),
          tax: Number(b._sum.taxTotal ?? 0),
          profit: Number(b._sum.estimatedProfit ?? 0),
        })),
        gstSlabs: gstLines.map((g) => ({
          gstRate: Number(g.gstRate),
          taxable: Number(g._sum.taxableAmount ?? 0),
          cgst: Number(g._sum.cgstAmount ?? 0),
          sgst: Number(g._sum.sgstAmount ?? 0),
          igst: Number(g._sum.igstAmount ?? 0),
          totalTax: Number(g._sum.taxAmount ?? 0),
        })),
        paymentMethods: paymentSplit.map((p) => ({
          method: p.method,
          count: p._count.id,
          amount: Number(p._sum.amount ?? 0),
        })),
        counterSessions: counterSessions.map((cs) => ({
          id: cs.id,
          counter: `${cs.counter.name} (${cs.counter.code})`,
          cashier: cs.user.name,
          status: cs.status,
          openingFloat: Number(cs.openingFloat),
          expected: cs.closingCashExpected ? Number(cs.closingCashExpected) : null,
          actual: cs.closingCashActual ? Number(cs.closingCashActual) : null,
          variance: cs.variance ? Number(cs.variance) : null,
          openedAt: cs.openedAt,
          closedAt: cs.closedAt,
        })),
        supplierOutstanding: supplierDues.map((s) => ({ ...s, outstandingBalance: Number(s.outstandingBalance) })),
      },
    });
  })
);

// ============================================================================
// REPORT EXPORTS (CSV & PDF)
// ============================================================================

reportsRouter.get(
  '/export',
  requirePermission('reports.export'),
  requireFeature('data_export'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const format = req.query.format === 'pdf' ? 'pdf' : 'csv';
    const { from, to } = parseDateRange(req.query as Record<string, unknown>);

    const invoices = await prisma.invoice.findMany({
      where: { ...(branchId ? { branchId } : {}), createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: 'desc' },
      include: { branch: { select: { code: true } }, cashier: { select: { name: true } }, customer: { select: { name: true } } },
    });

    if (format === 'csv') {
      const rows = invoices.map((i) => ({
        InvoiceNumber: sanitizeCsvCell(i.invoiceNumber),
        Date: i.createdAt.toISOString(),
        Branch: sanitizeCsvCell(i.branch.code),
        Cashier: sanitizeCsvCell(i.cashier.name),
        Customer: sanitizeCsvCell(i.customer?.name ?? 'Walk-in'),
        Status: i.status,
        PaymentStatus: i.paymentStatus,
        Subtotal: Number(i.subtotal).toFixed(2),
        Discount: (Number(i.itemDiscountTotal) + Number(i.billDiscountAmount)).toFixed(2),
        Taxable: Number(i.taxableAmount).toFixed(2),
        CGST: Number(i.cgstAmount).toFixed(2),
        SGST: Number(i.sgstAmount).toFixed(2),
        IGST: Number(i.igstAmount).toFixed(2),
        GrandTotal: Number(i.grandTotal).toFixed(2),
        EstimatedProfit: Number(i.estimatedProfit).toFixed(2),
      }));
      const csv = stringifyCsv(rows, { header: true });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="sales-report.csv"');
      res.send(csv);
      return;
    }

    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="sales-report.pdf"');
      res.send(Buffer.concat(chunks));
    });

    doc.font('Helvetica-Bold').fontSize(16).text('RetailPOS Enterprise - Sales Report');
    doc.font('Helvetica').fontSize(9).text(`Period: ${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`);
    doc.moveDown();

    const total = invoices.reduce((acc, i) => acc + Number(i.grandTotal), 0);
    const totalTax = invoices.reduce((acc, i) => acc + Number(i.taxTotal), 0);
    doc.font('Helvetica-Bold').fontSize(10).text(`Invoices: ${invoices.length} | Total Sales: Rs. ${total.toFixed(2)} | Total Tax: Rs. ${totalTax.toFixed(2)}`);
    doc.moveDown();

    doc.font('Helvetica').fontSize(8.5);
    for (const i of invoices.slice(0, 120)) {
      doc.text(
        `${i.invoiceNumber}  |  ${i.createdAt.toISOString().slice(0, 10)}  |  ${i.branch.code}  |  ${(i.customer?.name ?? 'Walk-in').slice(0, 22)}  |  ${i.paymentStatus}  |  Rs. ${Number(i.grandTotal).toFixed(2)}`
      );
    }
    doc.end();
  })
);

// ============================================================================
// DEDICATED GST REPORTS MODULE (GSTR-1 & GSTR-3B READY, DECIMAL-SAFE)
// ============================================================================

function resolveGstRange(query: Record<string, unknown>) {
  const period = String(query.period || 'monthly').toLowerCase();
  const now = new Date();
  let from: Date;
  let to: Date = new Date(now);
  to.setHours(23, 59, 59, 999);

  if (period === 'daily') {
    from = new Date(now);
    from.setHours(0, 0, 0, 0);
  } else if (period === 'weekly') {
    from = new Date(now.getTime() - 6 * 86400 * 1000);
    from.setHours(0, 0, 0, 0);
  } else if (period === 'monthly') {
    from = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  } else if (period === 'fy') {
    const startYr = now.getMonth() + 1 >= 4 ? now.getFullYear() : now.getFullYear() - 1;
    from = new Date(startYr, 3, 1, 0, 0, 0, 0);
    to = new Date(startYr + 1, 2, 31, 23, 59, 59, 999);
  } else {
    const custom = parseDateRange(query);
    from = custom.from;
    to = custom.to;
  }
  return { period, from, to };
}

async function computeGstReport(branchId: string | undefined, from: Date, to: Date) {
  const branchWhere = branchId ? { branchId } : {};
  const [invoices, grns] = await Promise.all([
    prisma.invoice.findMany({
      where: { ...branchWhere, createdAt: { gte: from, lte: to } },
      orderBy: { createdAt: 'asc' },
      include: {
        customer: { select: { name: true, gstin: true, stateCode: true } },
        branch: { select: { code: true, name: true, stateCode: true } },
        items: true,
      },
    }),
    prisma.goodsReceipt.findMany({
      where: { ...branchWhere, receivedAt: { gte: from, lte: to } },
      orderBy: { receivedAt: 'asc' },
      include: {
        supplier: { select: { name: true, gstin: true } },
        items: true,
      },
    }),
  ]);

  let totalTaxable = new Decimal(0);
  let exemptSales = new Decimal(0);
  let zeroRatedSales = new Decimal(0);
  let totalCgst = new Decimal(0);
  let totalSgst = new Decimal(0);
  let totalIgst = new Decimal(0);
  let totalGst = new Decimal(0);
  let totalSales = new Decimal(0);
  let b2bCount = 0;
  let b2bValue = new Decimal(0);
  let b2cValue = new Decimal(0);

  const slabMap = new Map<string, { gstRate: number; taxable: Decimal; cgst: Decimal; sgst: Decimal; igst: Decimal; totalTax: Decimal; lineCount: number }>();
  const hsnMap = new Map<string, { hsnCode: string; gstRate: number; qty: Decimal; taxable: Decimal; tax: Decimal; total: Decimal }>();

  const invoiceRows = invoices.map((inv) => {
    let invExempt = new Decimal(0);
    for (const item of inv.items) {
      const rateDec = new Decimal(item.gstRate);
      const rateKey = rateDec.toFixed(2);
      const taxable = new Decimal(item.taxableAmount);
      const cgst = new Decimal(item.cgstAmount);
      const sgst = new Decimal(item.sgstAmount);
      const igst = new Decimal(item.igstAmount);
      const tax = new Decimal(item.taxAmount);
      const lineTotal = new Decimal(item.lineTotal);

      if (rateDec.eq(0)) {
        exemptSales = exemptSales.add(taxable);
        zeroRatedSales = zeroRatedSales.add(taxable);
        invExempt = invExempt.add(taxable);
      }

      const s = slabMap.get(rateKey) ?? {
        gstRate: Number(rateDec),
        taxable: new Decimal(0),
        cgst: new Decimal(0),
        sgst: new Decimal(0),
        igst: new Decimal(0),
        totalTax: new Decimal(0),
        lineCount: 0,
      };
      s.taxable = s.taxable.add(taxable);
      s.cgst = s.cgst.add(cgst);
      s.sgst = s.sgst.add(sgst);
      s.igst = s.igst.add(igst);
      s.totalTax = s.totalTax.add(tax);
      s.lineCount += 1;
      slabMap.set(rateKey, s);

      const hsn = (item.hsnCode || 'UNSPECIFIED').trim();
      const hKey = `${hsn}::${rateKey}`;
      const h = hsnMap.get(hKey) ?? {
        hsnCode: hsn,
        gstRate: Number(rateDec),
        qty: new Decimal(0),
        taxable: new Decimal(0),
        tax: new Decimal(0),
        total: new Decimal(0),
      };
      h.qty = h.qty.add(item.quantity);
      h.taxable = h.taxable.add(taxable);
      h.tax = h.tax.add(tax);
      h.total = h.total.add(lineTotal);
      hsnMap.set(hKey, h);
    }

    const invTaxable = new Decimal(inv.taxableAmount);
    const invCgst = new Decimal(inv.cgstAmount);
    const invSgst = new Decimal(inv.sgstAmount);
    const invIgst = new Decimal(inv.igstAmount);
    const invTax = new Decimal(inv.taxTotal);
    const invGrand = new Decimal(inv.grandTotal);

    totalTaxable = totalTaxable.add(invTaxable);
    totalCgst = totalCgst.add(invCgst);
    totalSgst = totalSgst.add(invSgst);
    totalIgst = totalIgst.add(invIgst);
    totalGst = totalGst.add(invTax);
    totalSales = totalSales.add(invGrand);

    const hasGstin = Boolean(inv.customer?.gstin?.trim());
    if (hasGstin) {
      b2bCount++;
      b2bValue = b2bValue.add(invGrand);
    } else {
      b2cValue = b2cValue.add(invGrand);
    }

    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      date: inv.createdAt.toISOString(),
      branchCode: inv.branch.code,
      customerName: inv.customer?.name || 'Walk-in Customer',
      customerGstin: inv.customer?.gstin || '',
      supplyType: hasGstin ? 'B2B' : 'B2C',
      placeOfSupply: inv.customer?.stateCode || inv.branch.stateCode || '33',
      isInterState: inv.isInterState,
      taxableValue: Number(invTaxable.toFixed(2)),
      exemptValue: Number(invExempt.toFixed(2)),
      cgst: Number(invCgst.toFixed(2)),
      sgst: Number(invSgst.toFixed(2)),
      igst: Number(invIgst.toFixed(2)),
      totalGst: Number(invTax.toFixed(2)),
      grandTotal: Number(invGrand.toFixed(2)),
    };
  });

  // Purchase-side ITC data from GoodsReceipts
  let purchaseTaxable = new Decimal(0);
  let purchaseGstTotal = new Decimal(0);
  let purchaseGrandTotal = new Decimal(0);
  const purchaseRows = grns.map((g) => {
    const sub = new Decimal(g.subtotal);
    const tax = new Decimal(g.taxTotal);
    const grand = new Decimal(g.grandTotal);
    purchaseTaxable = purchaseTaxable.add(sub);
    purchaseGstTotal = purchaseGstTotal.add(tax);
    purchaseGrandTotal = purchaseGrandTotal.add(grand);
    return {
      grnNumber: g.grnNumber,
      invoiceRef: g.invoiceRef,
      date: g.receivedAt.toISOString(),
      supplierName: g.supplier.name,
      supplierGstin: g.supplier.gstin,
      taxableValue: Number(sub.toFixed(2)),
      gstTotal: Number(tax.toFixed(2)),
      grandTotal: Number(grand.toFixed(2)),
    };
  });

  const netGstPayable = totalGst.sub(purchaseGstTotal).toDecimalPlaces(2);

  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    summary: {
      invoiceCount: invoices.length,
      taxableSales: Number(totalTaxable.toFixed(2)),
      exemptSales: Number(exemptSales.toFixed(2)),
      zeroRatedSales: Number(zeroRatedSales.toFixed(2)),
      cgst: Number(totalCgst.toFixed(2)),
      sgst: Number(totalSgst.toFixed(2)),
      igst: Number(totalIgst.toFixed(2)),
      totalGstCollected: Number(totalGst.toFixed(2)),
      totalSalesAmount: Number(totalSales.toFixed(2)),
    },
    purchaseTaxSummary: {
      grnCount: grns.length,
      purchaseTaxable: Number(purchaseTaxable.toFixed(2)),
      inputTaxCredit: Number(purchaseGstTotal.toFixed(2)),
      purchaseGrandTotal: Number(purchaseGrandTotal.toFixed(2)),
      netGstPayable: Number(netGstPayable.toFixed(2)),
    },
    slabSummary: Array.from(slabMap.values())
      .sort((a, b) => a.gstRate - b.gstRate)
      .map((s) => ({
        gstRate: s.gstRate,
        lineCount: s.lineCount,
        taxable: Number(s.taxable.toFixed(2)),
        cgst: Number(s.cgst.toFixed(2)),
        sgst: Number(s.sgst.toFixed(2)),
        igst: Number(s.igst.toFixed(2)),
        totalTax: Number(s.totalTax.toFixed(2)),
      })),
    gstr1: {
      b2bCount,
      b2bValue: Number(b2bValue.toFixed(2)),
      b2cValue: Number(b2cValue.toFixed(2)),
      hsnSummary: Array.from(hsnMap.values()).map((h) => ({
        hsnCode: h.hsnCode,
        gstRate: h.gstRate,
        qty: Number(h.qty.toFixed(3)),
        taxable: Number(h.taxable.toFixed(2)),
        tax: Number(h.tax.toFixed(2)),
        total: Number(h.total.toFixed(2)),
      })),
    },
    gstr3b: {
      outwardTaxableSupplies: Number(totalTaxable.sub(exemptSales).toFixed(2)),
      outwardExemptNilRated: Number(exemptSales.toFixed(2)),
      outputCgst: Number(totalCgst.toFixed(2)),
      outputSgst: Number(totalSgst.toFixed(2)),
      outputIgst: Number(totalIgst.toFixed(2)),
      eligibleItc: Number(purchaseGstTotal.toFixed(2)),
      netPayableCash: Number(Decimal.max(0, netGstPayable).toFixed(2)),
    },
    invoices: invoiceRows,
    purchases: purchaseRows,
  };
}

reportsRouter.get(
  '/gst',
  requirePermission('reports.tax'),
  requireFeature('standard_reports'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const { period, from, to } = resolveGstRange(req.query as Record<string, unknown>);
    const data = await computeGstReport(branchId, from, to);
    res.json({ success: true, data: { period, ...data } });
  })
);

reportsRouter.get(
  '/gst/export',
  requirePermission('reports.tax'),
  requireFeature('standard_reports'),
  asyncHandler(async (req, res) => {
    const branchId = resolveOptionalBranchFilter(req, typeof req.query.branchId === 'string' ? req.query.branchId : undefined);
    const format = String(req.query.format || 'csv').toLowerCase();
    const { period, from, to } = resolveGstRange(req.query as Record<string, unknown>);
    const data = await computeGstReport(branchId, from, to);
    const label = `${from.toISOString().slice(0, 10)}_to_${to.toISOString().slice(0, 10)}`;

    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      const sSum = wb.addWorksheet('Summary');
      sSum.columns = [{ header: 'Metric', key: 'metric', width: 32 }, { header: 'Amount (INR)', key: 'value', width: 20 }];
      sSum.addRows([
        { metric: 'Period', value: `${period.toUpperCase()} (${label})` },
        { metric: 'Invoice Count', value: data.summary.invoiceCount },
        { metric: 'Taxable Sales', value: data.summary.taxableSales },
        { metric: 'Exempt / Zero-Rated Sales', value: data.summary.exemptSales },
        { metric: 'CGST Collected', value: data.summary.cgst },
        { metric: 'SGST Collected', value: data.summary.sgst },
        { metric: 'IGST Collected', value: data.summary.igst },
        { metric: 'Total GST Collected', value: data.summary.totalGstCollected },
        { metric: 'Total Sales Amount', value: data.summary.totalSalesAmount },
        { metric: 'Purchase Taxable Value', value: data.purchaseTaxSummary.purchaseTaxable },
        { metric: 'Input Tax Credit (ITC)', value: data.purchaseTaxSummary.inputTaxCredit },
        { metric: 'Net GST Payable', value: data.purchaseTaxSummary.netGstPayable },
      ]);
      sSum.getRow(1).font = { bold: true };

      const sSlab = wb.addWorksheet('GST Slabs');
      sSlab.columns = [
        { header: 'GST %', key: 'gstRate', width: 12 },
        { header: 'Lines', key: 'lineCount', width: 10 },
        { header: 'Taxable', key: 'taxable', width: 16 },
        { header: 'CGST', key: 'cgst', width: 14 },
        { header: 'SGST', key: 'sgst', width: 14 },
        { header: 'IGST', key: 'igst', width: 14 },
        { header: 'Total Tax', key: 'totalTax', width: 16 },
      ];
      sSlab.addRows(data.slabSummary);
      sSlab.getRow(1).font = { bold: true };

      const sInv = wb.addWorksheet('Invoice-Wise GST');
      sInv.columns = [
        { header: 'Invoice #', key: 'invoiceNumber', width: 22 },
        { header: 'Date', key: 'date', width: 14 },
        { header: 'Supply', key: 'supplyType', width: 10 },
        { header: 'Customer', key: 'customerName', width: 24 },
        { header: 'GSTIN', key: 'customerGstin', width: 20 },
        { header: 'Taxable', key: 'taxableValue', width: 14 },
        { header: 'CGST', key: 'cgst', width: 12 },
        { header: 'SGST', key: 'sgst', width: 12 },
        { header: 'IGST', key: 'igst', width: 12 },
        { header: 'Total GST', key: 'totalGst', width: 14 },
        { header: 'Grand Total', key: 'grandTotal', width: 14 },
      ];
      sInv.addRows(data.invoices.map((i) => ({ ...i, date: i.date.slice(0, 10) })));
      sInv.getRow(1).font = { bold: true };

      const sHsn = wb.addWorksheet('GSTR-1 HSN');
      sHsn.columns = [
        { header: 'HSN Code', key: 'hsnCode', width: 16 },
        { header: 'GST %', key: 'gstRate', width: 10 },
        { header: 'Qty', key: 'qty', width: 12 },
        { header: 'Taxable', key: 'taxable', width: 14 },
        { header: 'Tax', key: 'tax', width: 14 },
        { header: 'Total', key: 'total', width: 14 },
      ];
      sHsn.addRows(data.gstr1.hsnSummary);
      sHsn.getRow(1).font = { bold: true };

      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="gst-report-${label}.xlsx"`);
      res.send(Buffer.from(buf));
      return;
    }

    if (format === 'pdf') {
      const doc = new PDFDocument({ size: 'A4', margin: 36 });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => {
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="gst-report-${label}.pdf"`);
        res.send(Buffer.concat(chunks));
      });
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#0f766e').text('BILZET - GST Compliance Report (GSTR-1 / GSTR-3B)');
      doc.font('Helvetica').fontSize(9).fillColor('#334155').text(`Period: ${period.toUpperCase()} (${label})`);
      doc.moveDown(0.7);
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#0f172a').text('Sales Tax Summary');
      doc.font('Helvetica').fontSize(9);
      doc.text(`Invoices: ${data.summary.invoiceCount}  |  Taxable Sales: Rs. ${data.summary.taxableSales.toFixed(2)}  |  Exempt: Rs. ${data.summary.exemptSales.toFixed(2)}`);
      doc.text(`CGST: Rs. ${data.summary.cgst.toFixed(2)}  |  SGST: Rs. ${data.summary.sgst.toFixed(2)}  |  IGST: Rs. ${data.summary.igst.toFixed(2)}  |  Total GST: Rs. ${data.summary.totalGstCollected.toFixed(2)}`);
      doc.text(`Total Sales: Rs. ${data.summary.totalSalesAmount.toFixed(2)}  |  Purchase ITC: Rs. ${data.purchaseTaxSummary.inputTaxCredit.toFixed(2)}  |  Net GST Payable: Rs. ${data.purchaseTaxSummary.netGstPayable.toFixed(2)}`);
      doc.moveDown(0.6);
      doc.font('Helvetica-Bold').fontSize(10).text('GST Slab Summary');
      doc.font('Helvetica').fontSize(8.5);
      for (const s of data.slabSummary) {
        doc.text(`${s.gstRate}%  |  Taxable: Rs. ${s.taxable.toFixed(2)}  |  CGST: Rs. ${s.cgst.toFixed(2)}  |  SGST: Rs. ${s.sgst.toFixed(2)}  |  IGST: Rs. ${s.igst.toFixed(2)}  |  Tax: Rs. ${s.totalTax.toFixed(2)}`);
      }
      doc.moveDown(0.6);
      doc.font('Helvetica-Bold').fontSize(10).text('Invoice-Wise GST');
      doc.font('Helvetica').fontSize(7.5);
      for (const i of data.invoices.slice(0, 120)) {
        if (doc.y > 760) doc.addPage();
        doc.text(`${i.invoiceNumber} | ${i.date.slice(0, 10)} | ${i.supplyType} | ${i.customerName.slice(0, 20)} | Taxbl: ${i.taxableValue.toFixed(2)} | GST: ${i.totalGst.toFixed(2)} | Total: ${i.grandTotal.toFixed(2)}`);
      }
      doc.end();
      return;
    }

    const csv = stringifyCsv(
      data.invoices.map((i) => ({
        InvoiceNumber: sanitizeCsvCell(i.invoiceNumber),
        Date: i.date.slice(0, 10),
        Branch: sanitizeCsvCell(i.branchCode),
        SupplyType: i.supplyType,
        Customer: sanitizeCsvCell(i.customerName),
        CustomerGSTIN: sanitizeCsvCell(i.customerGstin),
        PlaceOfSupply: i.placeOfSupply,
        TaxableValue: i.taxableValue.toFixed(2),
        ExemptValue: i.exemptValue.toFixed(2),
        CGST: i.cgst.toFixed(2),
        SGST: i.sgst.toFixed(2),
        IGST: i.igst.toFixed(2),
        TotalGST: i.totalGst.toFixed(2),
        GrandTotal: i.grandTotal.toFixed(2),
      })),
      { header: true }
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="gst-report-${label}.csv"`);
    res.send(csv);
  })
);
