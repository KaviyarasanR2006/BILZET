import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { generateInvoicePdf } from './invoicePdf.js';
import { DEFAULT_APP_CONFIG } from '../config/defaults.js';
import { createApp } from '../app.js';

describe('Invoice PDF Generator (Thermal 80mm / 58mm / A4)', () => {
  const sampleInvoice = {
    invoiceNumber: 'INV-CHN-2627-00001',
    createdAt: new Date('2026-12-26T10:30:00Z'),
    saleType: 'RETAIL',
    status: 'COMPLETED',
    paymentStatus: 'PAID',
    isInterState: false,
    taxInclusive: true,
    subtotal: 345,
    itemDiscountTotal: 15,
    billDiscountAmount: 10,
    loyaltyDiscount: 0,
    loyaltyEarned: 3,
    loyaltyRedeemed: 0,
    taxableAmount: 304.76,
    cgstAmount: 7.62,
    sgstAmount: 7.62,
    igstAmount: 0,
    taxTotal: 15.24,
    roundingAdjustment: 0,
    grandTotal: 320,
    amountReceived: 500,
    balanceReturned: 180,
    reprintCount: 0,
    branch: {
      name: 'Chennai Main Flagship',
      address: '142 Anna Salai',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pincode: '600017',
      phone: '044-24341234',
      email: 'chennai@retailpos.local',
      gstin: '33AABCR1234F1Z5',
    },
    cashier: { name: 'Arun Kumar' },
    customer: { name: 'Lakshmi Narayanan', phone: '9840112233', gstin: '', address: 'T. Nagar' },
    items: [
      {
        productName: 'Filter Coffee Powder (250 g)',
        sku: 'BEV-001',
        hsnCode: '0901',
        unitCode: 'PKT',
        quantity: 2,
        unitPrice: 160,
        mrp: 175,
        discountAmount: 15,
        gstRate: 5,
        cgstAmount: 3.63,
        sgstAmount: 3.63,
        igstAmount: 0,
        taxAmount: 7.26,
        lineTotal: 305,
      },
    ],
    payments: [{ method: 'CASH', amount: 500, referenceNo: '' }],
  };

  it('generates valid A4 PDF with embedded barcode', async () => {
    const buf = await generateInvoicePdf(sampleInvoice, DEFAULT_APP_CONFIG, 'A4');
    expect(buf.byteLength).toBeGreaterThan(1000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('generates valid Thermal 80mm receipt PDF', async () => {
    const buf = await generateInvoicePdf(sampleInvoice, DEFAULT_APP_CONFIG, 'THERMAL_80');
    expect(buf.byteLength).toBeGreaterThan(1000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('generates valid Thermal 58mm receipt PDF', async () => {
    const buf = await generateInvoicePdf(sampleInvoice, DEFAULT_APP_CONFIG, 'THERMAL_58');
    expect(buf.byteLength).toBeGreaterThan(1000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});

describe('Express Security & Route Guards (HTTP Integration)', () => {
  const app = createApp();

  it('sets Helmet security headers and rejects protected routes without session', async () => {
    const adminRes = await request(app).get('/api/v1/admin/config');
    expect(adminRes.status).toBe(401);
    expect(adminRes.headers['x-content-type-options']).toBe('nosniff');
    expect(adminRes.body.error.code).toBe('UNAUTHORIZED');

    const posRes = await request(app).post('/api/v1/pos/checkout').send({});
    expect(posRes.status).toBe(401);

    const invRes = await request(app).get('/api/v1/inventory/stock');
    expect(invRes.status).toBe(401);
  });

  it('validates malformed email on OTP request', async () => {
    const res = await request(app).post('/api/v1/auth/request-otp').send({ email: 'bad-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('validates malformed OTP format on verify endpoint', async () => {
    const res = await request(app).post('/api/v1/auth/verify-otp').send({ email: 'user@example.com', otp: '12AB' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns structured 404 for unknown API endpoint', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
