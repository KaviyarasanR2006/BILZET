import { Router } from 'express';
import { Decimal } from 'decimal.js';
import { stringify as stringifyCsv } from 'csv-stringify/sync';
import PDFDocument from 'pdfkit';
import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../lib/errors.js';
import { requireAuth, requireFeature, requirePermission } from '../middleware/auth.js';
import { resolveOptionalBranchFilter } from '../lib/branch.js';
import { sanitizeCsvCell } from '../lib/crypto.js';

export const reportsRouter = Router();
reportsRouter.use(requireAuth);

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
      weekInvoices,
      paymentGroups,
      topItems,
      recentInvoices,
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
      prisma.productBatch.count({
        where: { ...branchWhere, qtyOnHand: { gt: 0 }, expiryDate: { lte: thirtyDaysOut } },
      }),
      prisma.branchInventory.findMany({
        where: branchWhere,
        select: { qtyOnHand: true, averageCost: true, product: { select: { reorderLevel: true, purchasePrice: true } } },
      }),
      prisma.customer.aggregate({
        where: { isActive: true },
        _sum: { outstandingBalance: true },
      }),
      prisma.invoice.count({
        where: { ...branchWhere, paymentStatus: { in: ['PARTIAL', 'CREDIT', 'UNPAID'] } },
      }),
    ]);

    const lowStockCount = invRows.filter((r) => Number(r.qtyOnHand) <= Number(r.product.reorderLevel)).length;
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
          inventoryValue: Number(inventoryValue.toFixed(2)),
          customerOutstanding: Number(customerDueAgg._sum.outstandingBalance ?? 0),
          pendingPayments: pendingInvoicesCount,
          lowStockCount,
          expiringSoonCount: expiringCount,
        },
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
        where: { outstandingBalance: { gt: 0 } },
        orderBy: { outstandingBalance: 'desc' },
        select: { id: true, code: true, name: true, phone: true, outstandingBalance: true },
      }),
    ]);

    const users = await prisma.user.findMany({ select: { id: true, name: true } });
    const userNames = new Map(users.map((u) => [u.id, u.name]));
    const branches = await prisma.branch.findMany({ select: { id: true, name: true, code: true } });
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
