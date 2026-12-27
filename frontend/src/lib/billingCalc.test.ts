import { describe, it, expect } from 'vitest';
import { previewCartTotals } from './billingCalc';

describe('Frontend POS Cart Preview Calculations', () => {
  it('matches decimal-safe GST calculations without float drift', () => {
    const res = previewCartTotals({
      lines: [
        {
          key: 'p1::BASE',
          productId: 'p1',
          productName: 'Coffee Powder',
          sku: 'BEV-001',
          unitCode: 'PKT',
          allowDecimalQty: false,
          quantity: 2,
          unitPrice: 105,
          retailPrice: 105,
          wholesalePrice: 90,
          mrp: 120,
          gstRate: 5,
          stockOnHand: 50,
          discountType: 'NONE',
          discountValue: 0,
        },
      ],
      taxInclusive: true,
      isInterState: false,
      billDiscountType: 'NONE',
      billDiscountValue: 0,
      loyaltyDiscount: 0,
      roundingMode: 'NEAREST_RUPEE',
    });

    expect(res.subtotal).toBe(210);
    expect(res.taxableAmount).toBe(200);
    expect(res.cgstAmount).toBe(5);
    expect(res.sgstAmount).toBe(5);
    expect(res.grandTotal).toBe(210);
  });

  it('applies inter-state IGST and bill discount correctly', () => {
    const res = previewCartTotals({
      lines: [
        {
          key: 'p2::BASE',
          productId: 'p2',
          productName: 'Oil',
          sku: 'GRC-003',
          unitCode: 'L',
          allowDecimalQty: true,
          quantity: 1,
          unitPrice: 100,
          retailPrice: 100,
          wholesalePrice: 90,
          mrp: 120,
          gstRate: 18,
          stockOnHand: 10,
          discountType: 'NONE',
          discountValue: 0,
        },
      ],
      taxInclusive: false,
      isInterState: true,
      billDiscountType: 'PERCENT',
      billDiscountValue: 10,
      loyaltyDiscount: 0,
      roundingMode: 'NONE',
    });

    expect(res.billDiscountAmount).toBe(10);
    expect(res.taxableAmount).toBe(90);
    expect(res.igstAmount).toBe(16.2);
    expect(res.grandTotal).toBe(106.2);
  });
});
