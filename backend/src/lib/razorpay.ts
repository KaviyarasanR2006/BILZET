import crypto from 'node:crypto';
import PDFDocument from 'pdfkit';
import { env } from '../config/env.js';
import { AppError } from './errors.js';

export function isRazorpayConfigured(): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

export async function createRazorpayOrder(params: {
  amountPaise: number;
  currency?: string;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<{ id: string; amount: number; currency: string; status: string }> {
  if (!isRazorpayConfigured()) {
    throw new AppError(
      503,
      'Razorpay is not configured on this server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in backend/.env to accept live/test payments.',
      'RAZORPAY_NOT_CONFIGURED'
    );
  }

  const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: params.amountPaise,
      currency: params.currency ?? 'INR',
      receipt: params.receipt,
      notes: params.notes ?? {},
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new AppError(502, `Razorpay order creation failed (${res.status}). ${errText.slice(0, 200)}`, 'RAZORPAY_ORDER_FAILED');
  }

  return res.json() as Promise<{ id: string; amount: number; currency: string; status: string }>;
}

export function verifyRazorpayPaymentSignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  if (!env.RAZORPAY_KEY_SECRET) return false;
  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_KEY_SECRET)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(params.signature.trim(), 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(rawBody: Buffer | string, signature: string): boolean {
  if (!env.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
  const expected = crypto
    .createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature.trim(), 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function generateSubscriptionReceiptPdf(data: {
  platformName: string;
  companyGstin: string;
  receiptNumber: string;
  paidAt: Date;
  tenantName: string;
  tenantEmail: string;
  tenantGstin?: string;
  planName: string;
  baseAmount: number;
  gstRate: number;
  gstAmount: number;
  totalAmount: number;
  razorpayPaymentId?: string | null;
  periodStart?: Date | null;
  periodEnd?: Date | null;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks: Buffer[] = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0F766E').text(data.platformName);
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text('SaaS Subscription Tax Invoice / Receipt');
    if (data.companyGstin) doc.text(`Supplier GSTIN: ${data.companyGstin}`);
    doc.moveDown();

    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#CBD5E1').stroke();
    doc.moveDown();

    doc.fillColor('#0F172A').fontSize(10);
    doc.font('Helvetica-Bold').text(`Receipt No: ${data.receiptNumber}`);
    doc.font('Helvetica').text(`Date: ${data.paidAt.toLocaleString('en-IN')}`);
    if (data.razorpayPaymentId) doc.text(`Razorpay Payment ID: ${data.razorpayPaymentId}`);
    doc.moveDown();

    doc.font('Helvetica-Bold').text('Billed To:');
    doc.font('Helvetica').text(data.tenantName);
    doc.text(data.tenantEmail);
    if (data.tenantGstin) doc.text(`GSTIN: ${data.tenantGstin}`);
    doc.moveDown();

    doc.font('Helvetica-Bold').text(`Plan: ${data.planName} Annual Subscription`);
    if (data.periodStart && data.periodEnd) {
      doc.font('Helvetica').text(`Validity: ${data.periodStart.toLocaleDateString('en-IN')} to ${data.periodEnd.toLocaleDateString('en-IN')}`);
    }
    doc.moveDown();

    const row = (label: string, val: string, bold = false) => {
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 12 : 10);
      doc.text(label, 48, y);
      doc.text(val, 400, y, { width: 147, align: 'right' });
      doc.y = y + (bold ? 22 : 18);
    };

    row('Base Subscription Amount', `Rs. ${data.baseAmount.toFixed(2)}`);
    row(`GST (${data.gstRate.toFixed(0)}%)`, `Rs. ${data.gstAmount.toFixed(2)}`);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#CBD5E1').stroke();
    doc.y += 8;
    row('Total Paid', `Rs. ${data.totalAmount.toFixed(2)}`, true);

    doc.moveDown(2);
    doc.font('Helvetica').fontSize(8.5).fillColor('#64748B')
      .text('This is a computer-generated subscription receipt. No physical signature is required.');
    doc.end();
  });
}
