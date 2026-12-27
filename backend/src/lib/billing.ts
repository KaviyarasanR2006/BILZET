import { Decimal } from 'decimal.js';

Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

export type DiscountType = 'NONE' | 'PERCENT' | 'FLAT';
export type RoundingMode = 'NONE' | 'NEAREST_RUPEE' | 'NEAREST_0_50';

export interface BillLineInput {
  productId: string;
  variantId?: string | null;
  batchId?: string | null;
  productName: string;
  sku: string;
  hsnCode?: string;
  unitCode?: string;
  quantity: number | string;
  unitPrice: number | string;
  unitCost?: number | string;
  mrp?: number | string;
  gstRate: number | string;
  discountType?: DiscountType;
  discountValue?: number | string;
}

export interface BillCalculationInput {
  items: BillLineInput[];
  taxInclusive: boolean;
  isInterState: boolean;
  billDiscountType: DiscountType;
  billDiscountValue: number | string;
  loyaltyDiscount?: number | string;
  roundingMode: RoundingMode;
}

export interface CalculatedBillLine {
  productId: string;
  variantId: string | null;
  batchId: string | null;
  productName: string;
  sku: string;
  hsnCode: string;
  unitCode: string;
  quantity: string;
  unitPrice: string;
  unitCost: string;
  mrp: string;
  discountType: DiscountType;
  discountValue: string;
  discountAmount: string;
  billDiscountShare: string;
  taxableAmount: string;
  gstRate: string;
  cgstRate: string;
  sgstRate: string;
  igstRate: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  taxAmount: string;
  lineTotal: string;
}

export interface BillCalculationResult {
  items: CalculatedBillLine[];
  subtotal: string;
  itemDiscountTotal: string;
  billDiscountAmount: string;
  loyaltyDiscount: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  taxTotal: string;
  preRoundTotal: string;
  roundingAdjustment: string;
  grandTotal: string;
  estimatedCost: string;
  estimatedProfit: string;
}

function money(val: Decimal): string {
  return val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

function qtyFmt(val: Decimal): string {
  return val.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toFixed(3);
}

function rateFmt(val: Decimal): string {
  return val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

function applyDiscount(base: Decimal, type: DiscountType, rawValue: Decimal): Decimal {
  if (type === 'NONE' || rawValue.lte(0) || base.lte(0)) return new Decimal(0);
  if (type === 'PERCENT') {
    const pct = Decimal.min(rawValue, new Decimal(100));
    return base.mul(pct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }
  return Decimal.min(rawValue, base).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function calculateRounding(amount: Decimal, mode: RoundingMode): { rounded: Decimal; adjustment: Decimal } {
  if (mode === 'NONE') {
    const exact = amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    return { rounded: exact, adjustment: new Decimal(0) };
  }
  if (mode === 'NEAREST_0_50') {
    const rounded = amount.mul(2).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).div(2).toDecimalPlaces(2);
    return { rounded, adjustment: rounded.sub(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) };
  }
  // NEAREST_RUPEE
  const rounded = amount.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toDecimalPlaces(2);
  return { rounded, adjustment: rounded.sub(amount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP) };
}

export function calculateBill(input: BillCalculationInput): BillCalculationResult {
  if (!input.items.length) {
    return {
      items: [],
      subtotal: '0.00',
      itemDiscountTotal: '0.00',
      billDiscountAmount: '0.00',
      loyaltyDiscount: '0.00',
      taxableAmount: '0.00',
      cgstAmount: '0.00',
      sgstAmount: '0.00',
      igstAmount: '0.00',
      taxTotal: '0.00',
      preRoundTotal: '0.00',
      roundingAdjustment: '0.00',
      grandTotal: '0.00',
      estimatedCost: '0.00',
      estimatedProfit: '0.00',
    };
  }

  let subtotal = new Decimal(0);
  let itemDiscountTotal = new Decimal(0);

  const prelim = input.items.map((item) => {
    const qty = new Decimal(item.quantity);
    const price = new Decimal(item.unitPrice);
    const cost = new Decimal(item.unitCost ?? 0);
    const mrp = new Decimal(item.mrp ?? item.unitPrice);
    const gstRate = Decimal.max(0, new Decimal(item.gstRate ?? 0));

    if (qty.lte(0)) throw new Error(`Invalid quantity for ${item.sku}`);
    if (price.lt(0)) throw new Error(`Invalid price for ${item.sku}`);

    const gross = qty.mul(price).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const dType = item.discountType ?? 'NONE';
    const dVal = new Decimal(item.discountValue ?? 0);
    const itemDisc = applyDiscount(gross, dType, dVal);
    const afterItemDisc = gross.sub(itemDisc);

    subtotal = subtotal.add(gross);
    itemDiscountTotal = itemDiscountTotal.add(itemDisc);

    return {
      item,
      qty,
      price,
      cost,
      mrp,
      gstRate,
      dType,
      dVal,
      gross,
      itemDisc,
      afterItemDisc,
    };
  });

  const netBeforeBillDisc = subtotal.sub(itemDiscountTotal);
  const rawBillDisc = applyDiscount(
    netBeforeBillDisc,
    input.billDiscountType ?? 'NONE',
    new Decimal(input.billDiscountValue ?? 0)
  );
  const maxLoyalty = Decimal.max(0, netBeforeBillDisc.sub(rawBillDisc));
  const loyaltyDisc = Decimal.min(
    maxLoyalty,
    Decimal.max(0, new Decimal(input.loyaltyDiscount ?? 0))
  ).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const totalOrderLevelDiscount = rawBillDisc.add(loyaltyDisc);

  // Allocate order-level discount proportionally across lines so GST per slab is exact
  let allocatedSoFar = new Decimal(0);
  let totalTaxable = new Decimal(0);
  let totalCgst = new Decimal(0);
  let totalSgst = new Decimal(0);
  let totalIgst = new Decimal(0);
  let totalTax = new Decimal(0);
  let totalLineGross = new Decimal(0);
  let totalCost = new Decimal(0);

  const calculatedLines: CalculatedBillLine[] = prelim.map((p, idx) => {
    let share = new Decimal(0);
    if (totalOrderLevelDiscount.gt(0) && netBeforeBillDisc.gt(0)) {
      if (idx === prelim.length - 1) {
        share = totalOrderLevelDiscount.sub(allocatedSoFar);
      } else {
        share = totalOrderLevelDiscount
          .mul(p.afterItemDisc)
          .div(netBeforeBillDisc)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }
      share = Decimal.min(share, p.afterItemDisc);
      allocatedSoFar = allocatedSoFar.add(share);
    }

    const netLineAmount = Decimal.max(0, p.afterItemDisc.sub(share));
    let taxable: Decimal;
    let taxAmt: Decimal;
    let lineTotal: Decimal;

    if (input.taxInclusive) {
      const divisor = new Decimal(1).add(p.gstRate.div(100));
      taxable = netLineAmount.div(divisor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      taxAmt = netLineAmount.sub(taxable).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      lineTotal = netLineAmount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } else {
      taxable = netLineAmount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      taxAmt = taxable.mul(p.gstRate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      lineTotal = taxable.add(taxAmt).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }

    let cgstRate = new Decimal(0);
    let sgstRate = new Decimal(0);
    let igstRate = new Decimal(0);
    let cgstAmount = new Decimal(0);
    let sgstAmount = new Decimal(0);
    let igstAmount = new Decimal(0);

    if (input.isInterState) {
      igstRate = p.gstRate;
      igstAmount = taxAmt;
    } else {
      cgstRate = p.gstRate.div(2);
      sgstRate = p.gstRate.div(2);
      cgstAmount = taxAmt.div(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      sgstAmount = taxAmt.sub(cgstAmount); // ensures cgst + sgst === taxAmt to the paisa
    }

    totalTaxable = totalTaxable.add(taxable);
    totalCgst = totalCgst.add(cgstAmount);
    totalSgst = totalSgst.add(sgstAmount);
    totalIgst = totalIgst.add(igstAmount);
    totalTax = totalTax.add(taxAmt);
    totalLineGross = totalLineGross.add(lineTotal);
    totalCost = totalCost.add(p.qty.mul(p.cost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));

    return {
      productId: p.item.productId,
      variantId: p.item.variantId ?? null,
      batchId: p.item.batchId ?? null,
      productName: p.item.productName,
      sku: p.item.sku,
      hsnCode: p.item.hsnCode ?? '',
      unitCode: p.item.unitCode ?? 'PCS',
      quantity: qtyFmt(p.qty),
      unitPrice: money(p.price),
      unitCost: money(p.cost),
      mrp: money(p.mrp),
      discountType: p.dType,
      discountValue: money(p.dVal),
      discountAmount: money(p.itemDisc),
      billDiscountShare: money(share),
      taxableAmount: money(taxable),
      gstRate: rateFmt(p.gstRate),
      cgstRate: rateFmt(cgstRate),
      sgstRate: rateFmt(sgstRate),
      igstRate: rateFmt(igstRate),
      cgstAmount: money(cgstAmount),
      sgstAmount: money(sgstAmount),
      igstAmount: money(igstAmount),
      taxAmount: money(taxAmt),
      lineTotal: money(lineTotal),
    };
  });

  const { rounded, adjustment } = calculateRounding(totalLineGross, input.roundingMode);
  const estimatedProfit = totalTaxable.sub(totalCost).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    items: calculatedLines,
    subtotal: money(subtotal),
    itemDiscountTotal: money(itemDiscountTotal),
    billDiscountAmount: money(rawBillDisc),
    loyaltyDiscount: money(loyaltyDisc),
    taxableAmount: money(totalTaxable),
    cgstAmount: money(totalCgst),
    sgstAmount: money(totalSgst),
    igstAmount: money(totalIgst),
    taxTotal: money(totalTax),
    preRoundTotal: money(totalLineGross),
    roundingAdjustment: money(adjustment),
    grandTotal: money(rounded),
    estimatedCost: money(totalCost),
    estimatedProfit: money(estimatedProfit),
  };
}

export function reconcilePayments(
  grandTotalStr: string,
  payments: Array<{ method: string; amount: number | string; isCredit?: boolean }>
): { totalPaid: string; nonCreditPaid: string; creditAmount: string; changeDue: string; paymentStatus: 'PAID' | 'PARTIAL' | 'CREDIT' } {
  const grandTotal = new Decimal(grandTotalStr);
  let totalTendered = new Decimal(0);
  let creditTotal = new Decimal(0);

  for (const p of payments) {
    const amt = new Decimal(p.amount);
    if (amt.lt(0)) throw new Error('Payment amount cannot be negative');
    totalTendered = totalTendered.add(amt);
    if (p.isCredit || p.method === 'CREDIT') {
      creditTotal = creditTotal.add(amt);
    }
  }

  const nonCredit = totalTendered.sub(creditTotal);
  const changeDue = totalTendered.gt(grandTotal) && creditTotal.eq(0)
    ? totalTendered.sub(grandTotal)
    : new Decimal(0);

  if (totalTendered.lt(grandTotal)) {
    throw new Error(`Insufficient payment: received ${money(totalTendered)}, required ${money(grandTotal)}`);
  }

  let paymentStatus: 'PAID' | 'PARTIAL' | 'CREDIT' = 'PAID';
  if (creditTotal.gt(0)) {
    paymentStatus = nonCredit.gt(0) ? 'PARTIAL' : 'CREDIT';
  }

  return {
    totalPaid: money(totalTendered),
    nonCreditPaid: money(nonCredit),
    creditAmount: money(creditTotal),
    changeDue: money(changeDue),
    paymentStatus,
  };
}
