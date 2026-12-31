import PDFDocument from 'pdfkit';
import bwipjs from 'bwip-js';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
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
  description?: string;
  notes?: string;
  termsAndConditions?: string;
  footerMessage?: string;
  paymentInstructions?: string;
  branch: {
    name: string;
    address: string;
    city: string;
    state: string;
    pincode: string;
    phone: string;
    email: string;
    gstin: string;
    logoUrl?: string | null;
    signatureUrl?: string | null;
    sealUrl?: string | null;
    invoiceFooter?: string | null;
    invoiceTerms?: string | null;
    invoiceTemplateStyle?: string | null;
    settings?: Record<string, any> | null;
  };
  cashier: { name: string };
  customer?: { name: string; phone: string; email?: string; gstin: string; address: string; logoUrl?: string | null } | null;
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
  const safeSym = sym === '₹' ? 'Rs.' : sym;
  return `${safeSym} ${val.toFixed(2)}`;
}

function loadLocalUploadImage(url?: string | null): Buffer | null {
  if (!url || typeof url !== 'string' || !url.startsWith('/uploads/')) return null;
  const filename = path.basename(url);
  const fullPath = path.resolve(env.UPLOAD_ABS_DIR, filename);
  if (!fullPath.startsWith(path.resolve(env.UPLOAD_ABS_DIR))) return null;
  if (!fs.existsSync(fullPath)) return null;
  try {
    return fs.readFileSync(fullPath);
  } catch {
    return null;
  }
}

function loadOfficialBilzetLogo(): Buffer | null {
  const candidates = [
    path.resolve(process.cwd(), 'assets/bilzet-logo.jpg'),
    path.resolve(process.cwd(), 'backend/assets/bilzet-logo.jpg'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p);
      } catch {
        // continue
      }
    }
  }
  return null;
}

export interface InvoicePdfOptions {
  forceBilzetBranding?: boolean;
}

export async function generateInvoicePdf(
  invoice: InvoicePdfInput,
  config: AppConfigPayload,
  format: 'THERMAL_80' | 'THERMAL_58' | 'A4' = 'A4',
  options: InvoicePdfOptions = {}
): Promise<Buffer> {
  const tpl = config.invoiceTemplate;
  const sym = config.billingRules.currencySymbol;
  const labels = tpl.customLabels ?? {};

  const branchSettings = (invoice.branch.settings && typeof invoice.branch.settings === 'object' ? invoice.branch.settings : {}) as Record<string, any>;
  const templateStyle = String(invoice.branch.invoiceTemplateStyle || tpl.templateStyle || 'CLASSIC').toUpperCase();
  const headerTitle = String(branchSettings.headerTitle || tpl.headerTitle || 'TAX INVOICE');
  const accentHex = templateStyle === 'MODERN' ? '#1e293b' : templateStyle === 'COMPACT' ? '#0369a1' : '#0f766e';

  const forceBilzet = Boolean(options.forceBilzetBranding);
  const showBilzetWatermark = forceBilzet || Boolean(branchSettings.showBilzetBranding);
  const officialBilzetBuf = showBilzetWatermark ? loadOfficialBilzetLogo() : null;

  const businessLogoBuf = forceBilzet
    ? officialBilzetBuf
    : tpl.showLogo
      ? loadLocalUploadImage(invoice.branch.logoUrl || config.themeConfig.logoUrl) || (showBilzetWatermark ? officialBilzetBuf : null)
      : showBilzetWatermark
        ? officialBilzetBuf
        : null;
  const customerLogoBuf = loadLocalUploadImage(invoice.customer?.logoUrl);
  const signatureBuf = loadLocalUploadImage(invoice.branch.signatureUrl || config.themeConfig.signatureUrl);
  const sealBuf = loadLocalUploadImage(invoice.branch.sealUrl || config.themeConfig.sealUrl);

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
    const extraNotesHeight =
      ((invoice.description || invoice.notes) ? 28 : 0) +
      (invoice.paymentInstructions || config.billingRules.paymentInstructions ? 24 : 0);
    const height = isThermal
      ? Math.max(460, 360 + invoice.items.length * 28 + (tpl.showTaxBreakdown ? 70 : 0) + extraNotesHeight)
      : 841.89;
    const margin = isThermal ? 10 : 40;

    const doc = new PDFDocument({ size: [width, height], margin, autoFirstPage: true });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const contentWidth = width - margin * 2;
    const dateStr = new Date(invoice.createdAt).toLocaleString('en-IN');

    const drawRule = (color = '#cbd5e1', gap = 6) => {
      doc.y += gap;
      doc.moveTo(margin, doc.y).lineTo(width - margin, doc.y).strokeColor(color).lineWidth(0.7).stroke();
      doc.y += gap;
    };

    if (isThermal) {
      // Compact thermal layout with proportional logos
      if (businessLogoBuf) {
        try {
          doc.image(businessLogoBuf, margin + (contentWidth - 64) / 2, doc.y, { fit: [64, 28], align: 'center' });
          doc.y += 32;
        } catch {
          // ignore corrupt image
        }
      }
      doc.font('Helvetica-Bold').fontSize(10.5).text(config.themeConfig.businessName, { align: 'center' });
      doc.font('Helvetica').fontSize(6.8).text(invoice.branch.name, { align: 'center' });
      const addrLine = [invoice.branch.address, invoice.branch.city, invoice.branch.state, invoice.branch.pincode]
        .filter(Boolean).join(', ');
      if (addrLine) doc.text(addrLine, { align: 'center' });
      if (invoice.branch.phone) doc.text(`Ph: ${invoice.branch.phone}`, { align: 'center' });
      if (tpl.showGstin && invoice.branch.gstin) {
        doc.font('Helvetica-Bold').text(`GSTIN: ${invoice.branch.gstin}`, { align: 'center' });
      }
      doc.y += 4;
      doc.font('Helvetica-Bold').fontSize(8.5).text(
        `${tpl.headerTitle || 'TAX INVOICE'}${invoice.reprintCount > 0 ? ' (DUPLICATE)' : ''}`,
        { align: 'center' }
      );
      drawRule('#cbd5e1', 4);

      doc.font('Helvetica').fontSize(6.5);
      doc.text(`${labels.invoiceNo || 'Invoice No'}: ${invoice.invoiceNumber}`);
      doc.text(`${labels.date || 'Date'}: ${dateStr}`);
      if (tpl.showCashier) doc.text(`${labels.cashier || 'Cashier'}: ${invoice.cashier.name}`);
      if (tpl.showCustomerDetails) {
        doc.text(`${labels.customer || 'Customer'}: ${invoice.customer?.name || 'Walk-in Customer'}`);
        if (invoice.customer?.phone) doc.text(`Ph: ${invoice.customer.phone}`);
      }
      drawRule('#cbd5e1', 4);

      doc.font('Helvetica-Bold').fontSize(6.5);
      const hy = doc.y;
      doc.text('ITEM', margin, hy, { width: contentWidth * 0.65 });
      doc.text('AMT', margin + contentWidth * 0.65, hy, { width: contentWidth * 0.35, align: 'right' });
      doc.y = hy + 10;
      doc.font('Helvetica').fontSize(6.3);
      for (const item of invoice.items) {
        doc.text(item.productName, margin, doc.y, { width: contentWidth });
        const meta = `${item.quantity} ${item.unitCode} x ${item.unitPrice.toFixed(2)} | GST ${item.gstRate.toFixed(0)}%`;
        const y = doc.y;
        doc.text(meta, margin, y, { width: contentWidth * 0.72 });
        doc.text(item.lineTotal.toFixed(2), margin + contentWidth * 0.72, y, { width: contentWidth * 0.28, align: 'right' });
        doc.y = Math.max(doc.y, y + 9);
      }
    } else {
      // ======================================================================
      // PROFESSIONAL A4 LAYOUT:
      // LEFT: Customer Logo  |  RIGHT: Business Logo  (proportional fit!)
      // ======================================================================
      const topY = margin;
      if (customerLogoBuf) {
        try {
          doc.image(customerLogoBuf, margin, topY, { fit: [110, 48] });
        } catch {
          // skip unreadable customer logo
        }
      }
      if (businessLogoBuf) {
        try {
          doc.image(businessLogoBuf, width - margin - 110, topY, { fit: [110, 48], align: 'right' });
        } catch {
          // skip unreadable business logo
        }
      }

      doc.y = topY + (customerLogoBuf || businessLogoBuf ? 56 : 8);

      // Centered TAX INVOICE banner (adapts color/style to CLASSIC, MODERN, COMPACT template)
      doc.rect(margin, doc.y, contentWidth, templateStyle === 'COMPACT' ? 22 : 26).fill(accentHex);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(templateStyle === 'COMPACT' ? 11 : 12.5).text(
        `${headerTitle}${invoice.reprintCount > 0 ? ' (DUPLICATE)' : ''}`,
        margin,
        doc.y + (templateStyle === 'COMPACT' ? 5 : 7),
        { width: contentWidth, align: 'center' }
      );
      doc.fillColor('#0f172a');
      doc.y += 18;

      // Metadata bar: Invoice No & Date
      const metaY = doc.y;
      doc.font('Helvetica-Bold').fontSize(9);
      doc.text(`${labels.invoiceNo || 'Invoice Number'}: ${invoice.invoiceNumber}`, margin, metaY, { width: contentWidth * 0.5 });
      doc.text(`${labels.date || 'Date'}: ${dateStr}`, margin + contentWidth * 0.5, metaY, { width: contentWidth * 0.5, align: 'right' });
      doc.y = metaY + 14;
      doc.font('Helvetica').fontSize(8.5).fillColor('#475569');
      const statusY = doc.y;
      doc.text(`Payment Status: ${invoice.paymentStatus}   |   Sale Type: ${invoice.saleType}`, margin, statusY, { width: contentWidth * 0.65 });
      if (tpl.showCashier) {
        doc.text(`${labels.cashier || 'Cashier'}: ${invoice.cashier.name}`, margin + contentWidth * 0.65, statusY, { width: contentWidth * 0.35, align: 'right' });
      }
      doc.fillColor('#0f172a');
      doc.y = statusY + 12;

      drawRule('#cbd5e1', 5);

      // Two-Column Party Info: Left = Customer Details, Right = Business Details
      const colW = (contentWidth - 20) / 2;
      const partyStartY = doc.y;

      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0f766e').text('CUSTOMER DETAILS', margin, partyStartY, { width: colW });
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(invoice.customer?.name || 'Walk-in Customer', margin, partyStartY + 12, { width: colW });
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      let leftY = doc.y;
      if (invoice.customer?.address) { doc.text(invoice.customer.address, margin, leftY, { width: colW }); leftY = doc.y; }
      if (invoice.customer?.phone) { doc.text(`Phone: ${invoice.customer.phone}`, margin, leftY, { width: colW }); leftY = doc.y; }
      if (invoice.customer?.email) { doc.text(`Email: ${invoice.customer.email}`, margin, leftY, { width: colW }); leftY = doc.y; }
      if (invoice.customer?.gstin) { doc.text(`GSTIN: ${invoice.customer.gstin}`, margin, leftY, { width: colW }); leftY = doc.y; }

      const rightX = margin + colW + 20;
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0f766e').text('BUSINESS DETAILS', rightX, partyStartY, { width: colW, align: 'right' });
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(invoice.branch.name || config.themeConfig.businessName, rightX, partyStartY + 12, { width: colW, align: 'right' });
      doc.font('Helvetica').fontSize(8.5).fillColor('#334155');
      let rightY = doc.y;
      if (invoice.branch.name && invoice.branch.name !== config.themeConfig.businessName) {
        doc.text(config.themeConfig.businessName, rightX, rightY, { width: colW, align: 'right' }); rightY = doc.y;
      }
      const bAddr = [invoice.branch.address, invoice.branch.city, invoice.branch.state, invoice.branch.pincode].filter(Boolean).join(', ');
      if (bAddr) { doc.text(bAddr, rightX, rightY, { width: colW, align: 'right' }); rightY = doc.y; }
      if (invoice.branch.phone) { doc.text(`Phone: ${invoice.branch.phone}`, rightX, rightY, { width: colW, align: 'right' }); rightY = doc.y; }
      if (invoice.branch.email) { doc.text(`Email: ${invoice.branch.email}`, rightX, rightY, { width: colW, align: 'right' }); rightY = doc.y; }
      if (tpl.showGstin && invoice.branch.gstin) {
        doc.font('Helvetica-Bold').text(`GSTIN: ${invoice.branch.gstin}`, rightX, rightY, { width: colW, align: 'right' });
        rightY = doc.y;
      }

      doc.fillColor('#0f172a');
      doc.y = Math.max(leftY, rightY) + 10;

      // Items Table Header: Product | Qty | Price | GST | Amount
      const renderTableHeader = () => {
        doc.rect(margin, doc.y, contentWidth, 20).fill('#f1f5f9');
        const hy = doc.y + 6;
        doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(8.5);
        doc.text('Product / SKU', margin + 6, hy, { width: 220 });
        doc.text('Qty', margin + 228, hy, { width: 55, align: 'right' });
        doc.text('Price', margin + 286, hy, { width: 70, align: 'right' });
        doc.text('GST', margin + 358, hy, { width: 65, align: 'right' });
        doc.text('Amount', margin + 425, hy, { width: contentWidth - 431, align: 'right' });
        doc.y += 22;
      };

      renderTableHeader();

      doc.font('Helvetica').fontSize(8.5);
      for (let idx = 0; idx < invoice.items.length; idx++) {
        const item = invoice.items[idx];
        if (doc.y > 700) {
          doc.addPage();
          doc.y = margin;
          renderTableHeader();
          doc.font('Helvetica').fontSize(8.5);
        }
        const rowY = doc.y + 3;
        doc.text(item.productName, margin + 6, rowY, { width: 220 });
        const afterNameY = doc.y;
        const subLine = `${item.sku}${tpl.showHsn && item.hsnCode ? ` | HSN: ${item.hsnCode}` : ''}${tpl.showDiscount && item.discountAmount > 0 ? ` | Disc: -${item.discountAmount.toFixed(2)}` : ''}`;
        doc.fontSize(7).fillColor('#64748b').text(subLine, margin + 6, afterNameY, { width: 220 });
        const rowBottomY = Math.max(doc.y, rowY + 14) + 4;

        doc.fontSize(8.5).fillColor('#0f172a');
        doc.text(`${item.quantity} ${item.unitCode}`, margin + 228, rowY, { width: 55, align: 'right' });
        doc.text(item.unitPrice.toFixed(2), margin + 286, rowY, { width: 70, align: 'right' });
        doc.text(`${item.gstRate.toFixed(0)}% (${item.taxAmount.toFixed(2)})`, margin + 358, rowY, { width: 65, align: 'right' });
        doc.font('Helvetica-Bold').text(item.lineTotal.toFixed(2), margin + 425, rowY, { width: contentWidth - 431, align: 'right' });
        doc.font('Helvetica');

        doc.moveTo(margin, rowBottomY).lineTo(width - margin, rowBottomY).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
        doc.y = rowBottomY + 2;
      }
    }

    if (!isThermal && doc.y > 620) {
      doc.addPage();
      doc.y = margin;
    }

    drawRule('#cbd5e1', 6);

    const lineKV = (k: string, v: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? (isThermal ? 8.5 : 11) : (isThermal ? 6.5 : 9));
      const labelX = isThermal ? margin : margin + contentWidth * 0.48;
      const boxW = isThermal ? contentWidth : contentWidth * 0.52;
      doc.text(k, labelX, y, { width: boxW * 0.58 });
      doc.text(v, labelX + boxW * 0.58, y, { width: boxW * 0.42, align: 'right' });
      doc.y = y + (bold ? (isThermal ? 13 : 18) : (isThermal ? 10 : 14));
    };

    lineKV('Subtotal', fmtMoney(sym, invoice.subtotal));
    if (tpl.showDiscount && (invoice.itemDiscountTotal > 0 || invoice.billDiscountAmount > 0)) {
      lineKV('Discount', `-${fmtMoney(sym, invoice.itemDiscountTotal + invoice.billDiscountAmount)}`);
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
    lineKV(labels.grandTotal || 'Grand Total', fmtMoney(sym, invoice.grandTotal), true);
    lineKV(labels.amountReceived || 'Amount Received', fmtMoney(sym, invoice.amountReceived));
    if (invoice.balanceReturned > 0) {
      lineKV(labels.change || 'Balance / Change', fmtMoney(sym, invoice.balanceReturned));
    }

    if (invoice.payments.length) {
      doc.y += 4;
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.5 : 8.5).text('Payments Received:', margin);
      doc.font('Helvetica').fontSize(isThermal ? 6.2 : 8);
      for (const p of invoice.payments) {
        doc.text(`• ${p.method}${p.referenceNo ? ` (${p.referenceNo})` : ''}: ${fmtMoney(sym, p.amount)}`, margin);
      }
    }

    // Editable Description / Notes, Payment Instructions, Terms & Conditions
    const descText = invoice.description || '';
    const notesText = invoice.notes || '';
    const payInstr = invoice.paymentInstructions || branchSettings.paymentInstructions || config.billingRules.paymentInstructions || '';
    const terms = invoice.termsAndConditions || invoice.branch.invoiceTerms || (tpl.showReturnPolicy ? config.billingRules.returnPolicy : '');
    const footer = invoice.footerMessage || invoice.branch.invoiceFooter || config.billingRules.invoiceFooter || '';

    if (descText || notesText) {
      drawRule('#e2e8f0', 5);
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.5 : 8.5).text('Description / Notes:', margin, doc.y, { width: contentWidth });
      doc.font('Helvetica').fontSize(isThermal ? 6 : 8).fillColor('#334155');
      if (descText) doc.text(descText, margin, doc.y, { width: contentWidth });
      if (notesText) doc.text(notesText, margin, doc.y, { width: contentWidth });
      doc.fillColor('#0f172a');
    }

    if (payInstr) {
      doc.y += 4;
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.2 : 8).text('Payment Instructions:', margin, doc.y, { width: contentWidth });
      doc.font('Helvetica').fontSize(isThermal ? 5.8 : 7.5).fillColor('#334155').text(payInstr, margin, doc.y, { width: contentWidth });
      doc.fillColor('#0f172a');
    }

    if (terms) {
      doc.y += 4;
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.2 : 8).text('Terms & Conditions:', margin, doc.y, { width: contentWidth });
      doc.font('Helvetica').fontSize(isThermal ? 5.6 : 7.2).fillColor('#475569').text(terms, margin, doc.y, { width: contentWidth });
      doc.fillColor('#0f172a');
    }

    // Authorized Seal & Signature Block (A4 only, proportional fit — never cropped or stretched!)
    if (!isThermal && (sealBuf || signatureBuf)) {
      if (doc.y > 700) {
        doc.addPage();
        doc.y = margin;
      }
      doc.y += 10;
      const sigTopY = doc.y;
      const boxW = 140;
      const rightBoxX = width - margin - boxW;
      doc.font('Helvetica-Bold').fontSize(8).fillColor('#475569').text(`For ${invoice.branch.name || config.themeConfig.businessName}`, rightBoxX, sigTopY, { width: boxW, align: 'center' });
      const imgY = sigTopY + 12;
      if (sealBuf) {
        try {
          doc.image(sealBuf, rightBoxX - 75, imgY, { fit: [64, 48] });
        } catch {
          // ignore unreadable seal
        }
      }
      if (signatureBuf) {
        try {
          doc.image(signatureBuf, rightBoxX + 10, imgY, { fit: [120, 42], align: 'center' });
        } catch {
          // ignore unreadable signature
        }
      }
      doc.y = imgY + 46;
      doc.moveTo(rightBoxX + 8, doc.y).lineTo(rightBoxX + boxW - 8, doc.y).strokeColor('#94a3b8').lineWidth(0.6).stroke();
      doc.font('Helvetica').fontSize(7.5).fillColor('#334155').text('Authorized Signatory', rightBoxX, doc.y + 3, { width: boxW, align: 'center' });
      doc.fillColor('#0f172a');
      doc.y += 14;
    }

    if (barcodePng) {
      doc.y += 8;
      const bw = Math.min(contentWidth * 0.78, isThermal ? 140 : 175);
      const bx = margin + (contentWidth - bw) / 2;
      doc.image(barcodePng, bx, doc.y, { width: bw });
      doc.y += 28;
    }

    if (footer) {
      doc.y += 4;
      doc.font('Helvetica-Bold').fontSize(isThermal ? 6.5 : 8.5).fillColor(accentHex).text(footer, margin, doc.y, { width: contentWidth, align: 'center' });
    }

    // Mandatory Free-Plan (or optional Paid-Plan) Official BILZET Branding Watermark
    if (showBilzetWatermark) {
      doc.y += isThermal ? 6 : 10;
      if (!isThermal && officialBilzetBuf) {
        try {
          doc.save();
          doc.opacity(0.08);
          doc.image(officialBilzetBuf, (width - 260) / 2, (height - 110) / 2, { fit: [260, 110], align: 'center' });
          doc.restore();
        } catch {
          // ignore watermark draw error
        }
      }
      doc.font('Helvetica-Bold').fontSize(isThermal ? 5.5 : 7.5).fillColor('#64748b').text(
        'Powered by BILZET — Smart Retail POS & GST Billing',
        margin,
        doc.y,
        { width: contentWidth, align: 'center' }
      );
      doc.fillColor('#0f172a');
    }

    doc.end();
  });
}
