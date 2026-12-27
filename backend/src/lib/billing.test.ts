import { describe, it, expect } from 'vitest';
import { calculateBill, calculateRounding, reconcilePayments } from './billing.js';
import { Decimal } from 'decimal.js';

describe('Decimal-Safe Billing & GST Engine', () => {
  it('handles empty cart cleanly', () => {
    const res = calculateBill({
      items: [],
      taxInclusive: true,
      isInterState: false,
      billDiscountType: 'NONE',
      billDiscountValue: 0,
      roundingMode: 'NONE',
    });
    expect(res.grandTotal).toBe('0.00');
    expect(res.taxTotal).toBe('0.00');
  });

  it('eliminates IEEE-754 floating-point errors (0.1 + 0.2)', () => {
    const res = calculateBill({
      items: [
        { productId: 'p1', productName: 'Item A', sku: 'A', quantity: 1, unitPrice: 0.1, gstRate: 0 },
        { productId: 'p2', productName: 'Item B', sku: 'B', quantity: 1, unitPrice: 0.2, gstRate: 0 },
      ],
      taxInclusive: true,
      isInterState: false,
      billDiscountType: 'NONE',
      billDiscountValue: 0,
      roundingMode: 'NONE',
    });
    expect(res.subtotal).toBe('0.30');
    expect(res.grandTotal).toBe('0.30');
  });

  it('computes tax-inclusive intra-state CGST + SGST accurately', () => {
    const res = calculateBill({
      items: [
        { productId: 'p1', productName: 'Oil', sku: 'O1', quantity: 2, unitPrice: 118, unitCost: 80, gstRate: 18 },
      ],
      taxInclusive: true,
      isInterState: false,
      billDiscountType: 'NONE',
      billDiscountValue: 0,
      roundingMode: 'NONE',
    });
    expect(res.subtotal).toBe('236.00');
    expect(res.taxableAmount).toBe('200.00');
    expect(res.cgstAmount).toBe('18.00');
    expect(res.sgstAmount).toBe('18.00');
    expect(res.igstAmount).toBe('0.00');
    expect(res.taxTotal).toBe('36.00');
    expect(res.grandTotal).toBe('236.00');
    expect(res.estimatedCost).toBe('160.00');
    expect(res.estimatedProfit).toBe('40.00');
  });

  it('computes tax-exclusive inter-state IGST accurately', () => {
    const res = calculateBill({
      items: [
        { productId: 'p1', productName: 'Rice', sku: 'R1', quantity: 1.5, unitPrice: 100, gstRate: 5 },
      ],
      taxInclusive: false,
      isInterState: true,
      billDiscountType: 'NONE',
      billDiscountValue: 0,
      roundingMode: 'NONE',
    });
    expect(res.subtotal).toBe('150.00');
    expect(res.taxableAmount).toBe('150.00');
    expect(res.cgstAmount).toBe('0.00');
    expect(res.sgstAmount).toBe('0.00');
    expect(res.igstAmount).toBe('7.50');
    expect(res.grandTotal).toBe('157.50');
  });

  it('applies item discount, proportional bill discount, and loyalty discount across mixed GST slabs', () => {
    const res = calculateBill({
      items: [
        { productId: 'p1', productName: 'Tea', sku: 'T1', quantity: 2, unitPrice: 100, gstRate: 5, discountType: 'PERCENT', discountValue: 10 },
        { productId: 'p2', productName: 'Soap', sku: 'S1', quantity: 1, unitPrice: 100, gstRate: 18, discountType: 'FLAT', discountValue: 20 },
      ],
      taxInclusive: true,
      isInterState: false,
      billDiscountType: 'FLAT',
      billDiscountValue: 60,
      loyaltyDiscount: 20,
      roundingMode: 'NEAREST_RUPEE',
    });
    // Gross = 200 + 100 = 300; itemDisc = 20 + 20 = 40; net = 260; bill+loyalty = 80; final = 180
    expect(res.subtotal).toBe('300.00');
    expect(res.itemDiscountTotal).toBe('40.00');
    expect(res.billDiscountAmount).toBe('60.00');
    expect(res.loyaltyDiscount).toBe('20.00');
    expect(res.grandTotal).toBe('180.00');
    // CGST + SGST must always equal taxTotal exactly
    expect(new Decimal(res.cgstAmount).add(res.sgstAmount).toFixed(2)).toBe(res.taxTotal);
  });

  it('handles rounding modes accurately', () => {
    expect(calculateRounding(new Decimal('100.49'), 'NEAREST_RUPEE').rounded.toFixed(2)).toBe('100.00');
    expect(calculateRounding(new Decimal('100.50'), 'NEAREST_RUPEE').rounded.toFixed(2)).toBe('101.00');
    expect(calculateRounding(new Decimal('100.50'), 'NEAREST_RUPEE').adjustment.toFixed(2)).toBe('0.50');
    expect(calculateRounding(new Decimal('100.30'), 'NEAREST_0_50').rounded.toFixed(2)).toBe('100.50');
  });

  it('reconciles split payments, change due, credit status, and rejects underpayment', () => {
    const split = reconcilePayments('500.00', [
      { method: 'UPI', amount: 300 },
      { method: 'CASH', amount: 250 },
    ]);
    expect(split.totalPaid).toBe('550.00');
    expect(split.changeDue).toBe('50.00');
    expect(split.paymentStatus).toBe('PAID');

    const partial = reconcilePayments('500.00', [
      { method: 'CASH', amount: 200 },
      { method: 'CREDIT', amount: 300, isCredit: true },
    ]);
    expect(partial.paymentStatus).toBe('PARTIAL');
    expect(partial.creditAmount).toBe('300.00');

    expect(() => reconcilePayments('500.00', [{ method: 'CASH', amount: 499.99 }])).toThrow(/Insufficient payment/);
  });

  it('rejects zero or negative line quantities', () => {
    expect(() =>
      calculateBill({
        items: [{ productId: 'p1', productName: 'Bad', sku: 'B1', quantity: -2, unitPrice: 10, gstRate: 0 }],
        taxInclusive: true,
        isInterState: false,
        billDiscountType: 'NONE',
        billDiscountValue: 0,
        roundingMode: 'NONE',
      })
    ).toThrow(/Invalid quantity/);
  });
});
