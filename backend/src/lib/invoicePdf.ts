import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js';
import type { AppConfigPayload } from '../config/defaults.js';

export interface InvoicePdfInput {
  invoiceNumber: string;
  createdAt: Date;
  saleType: string;
  status: string;
  paymentStatus: string;
  isInterState: boolean;
  taxInclusive: boolean;
  subtotal: number;
  itemDiscountTotal: number;
  billDiscountAmount: number;
  loyaltyDiscount: number;
  loyaltyEarned: number;
  loyaltyRedeemed: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  taxTotal: number;
  roundingAdjustment: number;
  grandTotal: number;
  amountReceived: number;
  balanceReturned: number;
  reprintCount: number;
  branch: {
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    phone: string;
    email: string;
    gstin: string;
  };
  cashier: { name: string };
  customer?: { name: string; phone: string; gstin: string; address: string } | null;
  items: Array<{
    productName: string;
    sku: string;
    hsnCode: string;
    unitCode: string;
    quantity: number;
    unitPrice: number;
    mrp: number;
    discountAmount: number;
    gstRate: number;
    cgstAmount: number;
    sgstAmount: number;
    igstAmount: number;
    taxAmount: number;
    lineTotal: number;
  }>;
  payments: Array<{ method: string; amount: number; referenceNo: string }>;
}

function fmtMoney(sym: string, val: number): string {
  // PDFKit standard Helvetica lacks ₹ glyph — use "Rs." for INR in PDF bytes
  const safeSym = sym === '₹' ? 'Rs.' : sym;
  return `${safeSym} ${val.toFixed(2)}`;
}

export async function generateInvoicePdf(
  invoice: InvoicePdfInput,
  config: AppConfigPayload,
  format: 'THERMAL_80' | 'THERMAL_58' | 'A4' = 'A4'
): Promise<Buffer> {
  const tpl = config.invoiceTemplate;
  const sym = config.billingRules.currencySymbol;
  const labels = tpl.customLabels ?? {};

  let barcodePng: Buffer | null = null;
  if (tpl.showBarcode) {
    try {
      barcodePng = await bwipjs.toBuffer({
        bcid: 'code128',
        text: invoice.invoiceNumber,
        scale: 2,
        height: 8,
        includetext: false,
      });
    } catch {
      barcodePng = null;
    }
  }

  return new Promise<Buffer>((resolve, reject) => {
    const isThermal = format !== 'A4';
    const width = format === 'THERMAL_58' ? 164 : format === 'THERMAL_80' ? 226 : 595.28;
    const height = isThermal ? Math.max(420, 320 + invoice.items.length * 28 + (tpl.showTaxBreakdown ? 65 : 0)) : 841.89;
    const margin = isThermal ? 10 : 38;

    const doc = new PDFDocument({ size: [width, height], margin });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const contentWidth = width - margin * 2;
    const dateStr = new Date(invoice.createdAt).toLocaleString('en-IN');

    // Header
    doc.font('Helvetica-Bold').fontSize(isThermal ? 11 : 18).text(config.themeConfig.businessName, { align: 'center' });
    doc.font('Helvetica').fontSize(isThermal ? 7 : 9).text(invoice.branch.name, { align: 'center' });
    const addrLine = [invoice.branch.address, invoice.branch.city, invoice.branch.state, invoice.branch.pincode]
      .filter(Boolean)
      .join(', ');
    if (addrLine) doc.text(addrLine, { align: 'center' });
    if (invoice.branch.phone) doc.text(`Ph: ${invoice.branch.phone}`, { align: 'center' });
    if (tpl.showGstin && invoice.branch.gstin) {
      doc.font('Helvetica-Bold').text(`GSTIN: ${invoice.branch.gstin}`, { align: 'center' });
    }
    doc.moveDown(0.3);
    doc.font('Helvetica-Bold').fontSize(isThermal ? 9 : 12).text(
      `${tpl.headerTitle || 'TAX INVOICE'}${invoice.reprintCount > 0 ? ' (DUPLICATE)' : ''}`,
      { align: 'center' }
    );

    const drawRule = () => {
      doc.moveDown(0.25);
      doc.moveTo(margin, doc.y).lineTo(width - margin, doc.y).strokeColor('#cbd5e1').lineWidth(0.6).stroke();
      doc.moveDown(0.25);
    };

    drawRule();

    // Meta Info
    doc.font('Helvetica').fontSize(isThermal ? 6.8 : 9);
    doc.text(`${labels.invoiceNo || 'Invoice No'}: ${invoice.invoiceNumber}`);
    doc.text(`${labels.date || 'Date & Time'}: ${dateStr}`);
    if (tpl.showCashier) doc.text(`${labels.cashier || 'Cashier'}: ${invoice.cashier.name}`);
    if (tpl.showCustomerDetails) {
      const custName = invoice.customer?.name || 'Walk-in Customer';
      doc.text(`${labels.customer || 'Customer'}: ${custName}${invoice.customer?.phone ? ` (${invoice.customer.phone})` : ''}`);
      if (invoice.customer?.gstin) doc.text(`Customer GSTIN: ${invoice.customer.gstin}`);
    }
    doc.text(`Payment Status: ${invoice.paymentStatus} | Sale Type: ${invoice.saleType}`);

    drawRule();

    if (isThermal) {
      // Compact thermal receipt item list
      doc.font('Helvetica-Bold').fontSize(6.5);
      doc.text('ITEM', margin, doc.y, { continued: true, width: contentWidth * 0.55 });
      doc.text('AMT', { align: 'right' });
      doc.font('Helvetica').fontSize(6.5);
      for (const item of invoice.items) {
        doc.text(item.productName, margin, doc.y, { width: contentWidth });
        const meta = `${item.quantity} ${item.unitCode} x ${item.unitPrice.toFixed(2)}${tpl.showMrp && item.mrp > 0 ? ` (MRP ${item.mrp.toFixed(2)})` : ''}${tpl.showHsn && item.hsnCode ? ` [${item.hsnCode}]` : ''}`;
        const y = doc.y;
        doc.text(meta, margin, y, { width: contentWidth * 0.7 });
        doc.text(item.lineTotal.toFixed(2), margin + contentWidth * 0.7, y, { width: contentWidth * 0.3, align: 'right' });
        if (tpl.showDiscount && item.discountAmount > 0) {
          doc.fillColor('#475569').text(`  Disc: -${item.discountAmount.toFixed(2)}`).fillColor('#000000');
        }
      }
    } else {
      // Structured A4 table
      const cols = [
        { label: 'Item / SKU', x: margin, w: 195, align: 'left' as const },
        { label: tpl.showHsn ? 'HSN' : '', x: margin + 195, w: 50, align: 'left' as const },
        { label: 'Qty', x: margin + 245, w: 45, align: 'right' as const },
        { label: 'Rate', x: margin + 290, w: 55, align: 'right' as const },
        { label: 'Disc', x: margin + 345, w: 45, align: 'right' as const },
        { label: 'GST%', x: margin + 390, w: 42, align: 'right' as const },
        { label: 'Total', x: margin + 432, w: 87, align: 'right' as const },
      ];
      doc.font('Helvetica-Bold').fontSize(8.5);
      const headerY = doc.y;
      for (const c of cols) {
        if (c.label) doc.text(c.label, c.x, headerY, { width: c.w, align: c.align });
      }
      doc.y = headerY + 14;
      drawRule();

      doc.font('Helvetica').fontSize(8.5);
      for (const item of invoice.items) {
        const y = doc.y;
        doc.text(`${item.productName}\n(${item.sku})`, cols[0].x, y, { width: cols[0].w });
        const nextY = doc.y;
        if (tpl.showHsn) doc.text(item.hsnCode || '-', cols[1].x, y, { width: cols[1].w });
        doc.text(`${item.quantity} ${item.unitCode}`, cols[2].x, y, { width: cols[2].w, align: 'right' });
        doc.text(item.unitPrice.toFixed(2), cols[3].x, y, { width: cols[3].w, align: 'right' });
        doc.text(tpl.showDiscount ? item.discountAmount.toFixed(2) : '-', cols[4].x, y, { width: cols[4].w, align: 'right' });
        doc.text(`${item.gstRate.toFixed(0)}%`, cols[5].x, y, { width: cols[5].w, align: 'right' });
        doc.text(item.lineTotal.toFixed(2), cols[6].x, y, { width: cols[6].w, align: 'right' });
        doc.y = Math.max(nextY, y + 16) + 4;
      }
    }

    drawRule();

    // Totals block
    const lineKV = (k: string, v: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? (isThermal ? 8.5 : 11) : (isThermal ? 6.8 : 9));
      doc.text(k, margin, y, { width: contentWidth * 0.62 });
      doc.text(v, margin + contentWidth * 0.62, y, { width: contentWidth * 0.38, align: 'right' });
      doc.y = y + (bold ? (isThermal ? 13 : 17) : (isThermal ? 10 : 14));
    };

    lineKV('Subtotal', fmtMoney(sym, invoice.subtotal));
    if (tpl.showDiscount && invoice.itemDiscountTotal > 0) {
      lineKV('Item Discounts', `-${fmtMoney(sym, invoice.itemDiscountTotal)}`);
    }
    if (tpl.showDiscount && invoice.billDiscountAmount > 0) {
      lineKV('Bill Discount', `-${fmtMoney(sym, invoice.billDiscountAmount)}`);
    }
    if (invoice.loyaltyDiscount > 0) {
      lineKV('Loyalty Discount', `-${fmtMoney(sym, invoice.loyaltyDiscount)}`);
    }
    if (tpl.showTaxBreakdown) {
      lineKV('Taxable Value', fmtMoney(sym, invoice.taxableAmount));
      if (invoice.isInterState) {
        lineKV('IGST', fmtMoney(sym, invoice.igstAmount));
      } else {
        lineKV('CGST', fmtMoney(sym, invoice.cgstAmount));
        lineKV('SGST', fmtMoney(sym, invoice.sgstAmount));
      }
    }
    if (invoice.roundingAdjustment !== 0) {
      lineKV('Rounding', fmtMoney(sym, invoice.roundingAdjustment));
    }
    drawRule();
    lineKV(labels.grandTotal || 'Grand Total', fmtMoney(sym, invoice.grandTotal), true);
    lineKV(labels.amountReceived || 'Amount Received', fmtMoney(sym, invoice.amountReceived));
    if (invoice.balanceReturned > 0) {
      lineKV(labels.change || 'Balance / Change', fmtMoney(sym, invoice.balanceReturned));
    }

    // Payments Breakdown
    if (invoice.payments.length) {
      doc.moveDown(0.2);
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.5 : 8.5).text('Payments:');
      doc.font('Helvetica');
      for (const p of invoice.payments) {
        lineKV(`  ${p.method}${p.referenceNo ? ` (${p.referenceNo})` : ''}`, fmtMoney(sym, p.amount));
      }
    }

    if (tpl.showLoyaltySummary && (invoice.loyaltyEarned > 0 || invoice.loyaltyRedeemed > 0)) {
      doc.moveDown(0.2);
      doc.font('Helvetica').fontSize(isThermal ? 6.5 : 8).text(
        `Loyalty Points: Earned +${invoice.loyaltyEarned} | Redeemed -${invoice.loyaltyRedeemed}`,
        { align: 'center' }
      );
    }

    if (barcodePng) {
      doc.moveDown(0.4);
      const bw = Math.min(contentWidth * 0.85, isThermal ? 150 : 190);
      const bx = margin + (contentWidth - bw) / 2;
      doc.image(barcodePng, bx, doc.y, { width: bw });
      doc.y += 28;
    }

    if (tpl.showReturnPolicy && config.billingRules.returnPolicy) {
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(isThermal ? 5.8 : 7.5).fillColor('#475569')
        .text(config.billingRules.returnPolicy, { align: 'center' })
        .fillColor('#000000');
    }

    if (config.billingRules.invoiceFooter) {
      doc.moveDown(0.3);
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.8 : 8.5)
        .text(config.billingRules.invoiceFooter, { align: 'center' });
    }

    doc.end();
  });
}
