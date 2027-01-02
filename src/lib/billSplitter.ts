/**
 * Exact integer-paisa table bill-splitting utilities for QRManager.
 * Uses largest-remainder (Hamilton) allocation so individual shares always sum
 * strictly to the restaurant grand total with zero rounding drift.
 */

export interface SeatOrderItem {
  seatId: string;
  name: string;
  unitPricePaisa: number;
  quantity: number;
}

export interface SeatBillBreakdown {
  seatId: string;
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargePaisa: number;
  vatPaisa: number;
  totalPaisa: number;
}

export interface SplitBySeatResult {
  subtotalPaisa: number;
  discountPaisa: number;
  serviceChargePaisa: number;
  vatPaisa: number;
  grandTotalPaisa: number;
  seats: SeatBillBreakdown[];
}

export function splitBillEqually(totalPaisa: number, dinerCount: number): number[] {
  if (!Number.isInteger(totalPaisa) || totalPaisa < 0) {
    throw new RangeError("totalPaisa must be a non-negative integer.");
  }
  if (!Number.isInteger(dinerCount) || dinerCount <= 0) {
    throw new RangeError("dinerCount must be a positive integer.");
  }
  const base = Math.floor(totalPaisa / dinerCount);
  const remainder = totalPaisa % dinerCount;
  return Array.from({ length: dinerCount }, (_, idx) => base + (idx < remainder ? 1 : 0));
}

function allocateProportionally(totalAmount: number, weights: number[]): number[] {
  const n = weights.length;
  if (n === 0) return [];
  if (totalAmount === 0) return new Array(n).fill(0);

  const weightSum = weights.reduce((acc, w) => acc + w, 0);
  if (weightSum <= 0) {
    return splitBillEqually(totalAmount, n);
  }

  const exact = weights.map((w, idx) => {
    const raw = (totalAmount * w) / weightSum;
    const floored = Math.floor(raw);
    return { idx, floored, frac: raw - floored };
  });

  const allocated = exact.map((e) => e.floored);
  let remainder = totalAmount - allocated.reduce((acc, v) => acc + v, 0);

  exact.sort((a, b) => b.frac - a.frac || a.idx - b.idx);
  for (let i = 0; i < remainder; i++) {
    allocated[exact[i].idx] += 1;
  }
  return allocated;
}

export function splitBillBySeat(params: {
  items: SeatOrderItem[];
  vatRatePct?: number;
  serviceChargePct?: number;
  discountPaisa?: number;
}): SplitBySeatResult {
  const vatRatePct = Math.max(0, Number(params.vatRatePct ?? 0));
  const serviceChargePct = Math.max(0, Number(params.serviceChargePct ?? 0));

  const seatSubtotals = new Map<string, number>();
  for (const item of params.items) {
    const seat = (item.seatId || "").trim();
    if (!seat) throw new Error("Every item must include a non-empty seatId.");
    if (!Number.isInteger(item.unitPricePaisa) || item.unitPricePaisa < 0) {
      throw new RangeError("unitPricePaisa must be a non-negative integer.");
    }
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new RangeError("quantity must be a positive integer.");
    }
    const lineTotal = item.unitPricePaisa * item.quantity;
    seatSubtotals.set(seat, (seatSubtotals.get(seat) ?? 0) + lineTotal);
  }

  const seatIds = Array.from(seatSubtotals.keys());
  const weights = seatIds.map((id) => seatSubtotals.get(id) ?? 0);
  const subtotalPaisa = weights.reduce((acc, v) => acc + v, 0);

  const requestedDiscount = Math.max(0, Math.round(Number(params.discountPaisa ?? 0)));
  const discountPaisa = Math.min(subtotalPaisa, requestedDiscount);
  const netAfterDiscount = subtotalPaisa - discountPaisa;
  const serviceChargePaisa = Math.round((netAfterDiscount * serviceChargePct) / 100);
  const vatPaisa = Math.round(((netAfterDiscount + serviceChargePaisa) * vatRatePct) / 100);
  const grandTotalPaisa = netAfterDiscount + serviceChargePaisa + vatPaisa;

  const seatDiscounts = allocateProportionally(discountPaisa, weights);
  const seatServiceCharges = allocateProportionally(serviceChargePaisa, weights);
  const seatVats = allocateProportionally(vatPaisa, weights);

  const seats: SeatBillBreakdown[] = seatIds.map((seatId, i) => {
    const sub = weights[i];
    const disc = seatDiscounts[i];
    const sc = seatServiceCharges[i];
    const vat = seatVats[i];
    return {
      seatId,
      subtotalPaisa: sub,
      discountPaisa: disc,
      serviceChargePaisa: sc,
      vatPaisa: vat,
      totalPaisa: sub - disc + sc + vat,
    };
  });

  return {
    subtotalPaisa,
    discountPaisa,
    serviceChargePaisa,
    vatPaisa,
    grandTotalPaisa,
    seats,
  };
}
