import Decimal from 'decimal.js';
import type { DiscountType } from '../types';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export interface CartLine {
  key: string;
  productId: string;
  variantId?: string | null;
  productName: string;
  sku: string;
  unitCode: string;
  allowDecimalQty: boolean;
  quantity: number;
  unitPrice: number;
  retailPrice: number;
  wholesalePrice: number;
  mrp: number;
  gstRate: number;
  stockOnHand: number;
  discountType: DiscountType;
  discountValue: number;
}

export function previewCartTotals(params: {
  lines: CartLine[];
  taxInclusive: boolean;
  isInterState: boolean;
  billDiscountType: DiscountType;
  billDiscountValue: number;
  loyaltyDiscount: number;
  roundingMode: 'NONE' | 'NEAREST_RUPEE' | 'NEAREST_0_50';
}) {
  let subtotal = new Decimal(0);
  let itemDiscountTotal = new Decimal(0);

  const prelim = params.lines.map((line) => {
    const gross = new Decimal(line.quantity).mul(line.unitPrice).toDecimalPlaces(2);
    let itemDisc = new Decimal(0);
    if (line.discountType === 'PERCENT' && line.discountValue > 0) {
      itemDisc = gross.mul(Math.min(100, line.discountValue)).div(100).toDecimalPlaces(2);
    } else if (line.discountType === 'FLAT' && line.discountValue > 0) {
      itemDisc = Decimal.min(gross, new Decimal(line.discountValue)).toDecimalPlaces(2);
    }
    subtotal = subtotal.add(gross);
    itemDiscountTotal = itemDiscountTotal.add(itemDisc);
    return { line, gross, itemDisc, afterDisc: gross.sub(itemDisc) };
  });

  const netBeforeBill = subtotal.sub(itemDiscountTotal);
  let billDisc = new Decimal(0);
  if (params.billDiscountType === 'PERCENT' && params.billDiscountValue > 0) {
    billDisc = netBeforeBill.mul(Math.min(100, params.billDiscountValue)).div(100).toDecimalPlaces(2);
  } else if (params.billDiscountType === 'FLAT' && params.billDiscountValue > 0) {
    billDisc = Decimal.min(netBeforeBill, new Decimal(params.billDiscountValue)).toDecimalPlaces(2);
  }
  const loyaltyDisc = Decimal.min(Decimal.max(0, netBeforeBill.sub(billDisc)), new Decimal(Math.max(0, params.loyaltyDiscount)));
  const orderDisc = billDisc.add(loyaltyDisc);

  let allocated = new Decimal(0);
  let taxableTotal = new Decimal(0);
  let cgst = new Decimal(0);
  let sgst = new Decimal(0);
  let igst = new Decimal(0);
  let taxTotal = new Decimal(0);
  let grossTotal = new Decimal(0);

  const lineTotals: Record<string, { discount: number; total: number; tax: number }> = {};

  prelim.forEach((p, idx) => {
    let share = new Decimal(0);
    if (orderDisc.gt(0) && netBeforeBill.gt(0)) {
      share = idx === prelim.length - 1
        ? orderDisc.sub(allocated)
        : orderDisc.mul(p.afterDisc).div(netBeforeBill).toDecimalPlaces(2);
      share = Decimal.min(share, p.afterDisc);
      allocated = allocated.add(share);
    }
    const netLine = Decimal.max(0, p.afterDisc.sub(share));
    const rate = new Decimal(p.line.gstRate);
    let taxable: Decimal;
    let taxAmt: Decimal;
    let finalLine: Decimal;

    if (params.taxInclusive) {
      taxable = netLine.div(new Decimal(1).add(rate.div(100))).toDecimalPlaces(2);
      taxAmt = netLine.sub(taxable).toDecimalPlaces(2);
      finalLine = netLine.toDecimalPlaces(2);
    } else {
      taxable = netLine.toDecimalPlaces(2);
      taxAmt = taxable.mul(rate).div(100).toDecimalPlaces(2);
      finalLine = taxable.add(taxAmt).toDecimalPlaces(2);
    }

    if (params.isInterState) {
      igst = igst.add(taxAmt);
    } else {
      const half = taxAmt.div(2).toDecimalPlaces(2);
      cgst = cgst.add(half);
      sgst = sgst.add(taxAmt.sub(half));
    }

    taxableTotal = taxableTotal.add(taxable);
    taxTotal = taxTotal.add(taxAmt);
    grossTotal = grossTotal.add(finalLine);
    lineTotals[p.line.key] = {
      discount: Number(p.itemDisc),
      tax: Number(taxAmt),
      total: Number(finalLine),
    };
  });

  let rounded = grossTotal;
  if (params.roundingMode === 'NEAREST_RUPEE') {
    rounded = grossTotal.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  } else if (params.roundingMode === 'NEAREST_0_50') {
    rounded = grossTotal.mul(2).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).div(2);
  }
  const roundingAdjustment = rounded.sub(grossTotal).toDecimalPlaces(2);

  return {
    lineTotals,
    subtotal: Number(subtotal.toFixed(2)),
    itemDiscountTotal: Number(itemDiscountTotal.toFixed(2)),
    billDiscountAmount: Number(billDisc.toFixed(2)),
    loyaltyDiscount: Number(loyaltyDisc.toFixed(2)),
    taxableAmount: Number(taxableTotal.toFixed(2)),
    cgstAmount: Number(cgst.toFixed(2)),
    sgstAmount: Number(sgst.toFixed(2)),
    igstAmount: Number(igst.toFixed(2)),
    taxTotal: Number(taxTotal.toFixed(2)),
    roundingAdjustment: Number(roundingAdjustment.toFixed(2)),
    grandTotal: Number(rounded.toFixed(2)),
  };
}
