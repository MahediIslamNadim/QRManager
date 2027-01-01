/**
 * Bangladesh mobile-wallet (bKash/Nagad/Rocket) TrxID & phone validator plus
 * integer-paisa shift cashbook reconciliation and duplicate TrxID fraud detection.
 */

export type PaymentMethod = "cash" | "bkash" | "nagad" | "rocket" | "card";
export type MobileWalletProvider = "bkash" | "nagad" | "rocket";

export interface MobileWalletTxInput {
  provider: MobileWalletProvider;
  senderPhone: string;
  trxId: string;
  amountPaisa: number;
}

export interface MobileWalletValidationResult {
  valid: boolean;
  normalizedPhone: string | null;
  normalizedTrxId: string | null;
  errors: string[];
}

const BD_PHONE_RE = /^(?:\+?88)?(01[3-9]\d{8})$/;

const TRX_PATTERNS: Record<MobileWalletProvider, RegExp> = {
  bkash: /^[A-Z0-9]{10}$/,
  nagad: /^[A-Z0-9]{8,12}$/,
  rocket: /^[A-Z0-9]{8,16}$/,
};

export function normalizeBdPhone(rawPhone: string): string | null {
  const digits = String(rawPhone ?? "").replace(/[\s\-()]/g, "");
  const match = BD_PHONE_RE.exec(digits);
  return match ? match[1] : null;
}

export function validateBdMobileWalletTx(
  tx: MobileWalletTxInput
): MobileWalletValidationResult {
  const errors: string[] = [];

  const normalizedPhone = normalizeBdPhone(tx.senderPhone);
  if (!normalizedPhone) {
    errors.push("Invalid Bangladesh mobile number (expected 01[3-9]XXXXXXXX)");
  }

  const normalizedTrxId = String(tx.trxId ?? "").trim().toUpperCase();
  const pattern = TRX_PATTERNS[tx.provider];
  if (!pattern || !pattern.test(normalizedTrxId)) {
    errors.push(`Invalid ${tx.provider} TrxID format`);
  }

  if (!Number.isInteger(tx.amountPaisa) || tx.amountPaisa <= 0) {
    errors.push("amountPaisa must be a positive integer");
  }

  return {
    valid: errors.length === 0,
    normalizedPhone,
    normalizedTrxId: errors.length === 0 ? normalizedTrxId : null,
    errors,
  };
}

export interface ShiftOrderRecord {
  orderId: string;
  totalPaisa: number;
  status: "completed" | "served" | "canceled";
}

export interface ShiftPaymentRecord {
  orderId: string;
  method: PaymentMethod;
  amountPaisa: number;
  trxId?: string;
}

export interface ShiftReconciliationReport {
  expectedPaisa: number;
  collectedPaisa: number;
  variancePaisa: number;
  balanced: boolean;
  byMethodPaisa: Record<PaymentMethod, number>;
  unpaidOrderIds: string[];
  duplicateTrxIds: string[];
}

/**
 * Reconciles completed/served restaurant orders against recorded shift payments
 * in exact integer paisa, flagging unpaid orders and reused mobile-wallet TrxIDs.
 */
export function reconcileShiftLedger(
  orders: ShiftOrderRecord[],
  payments: ShiftPaymentRecord[]
): ShiftReconciliationReport {
  const byMethodPaisa: Record<PaymentMethod, number> = {
    cash: 0,
    bkash: 0,
    nagad: 0,
    rocket: 0,
    card: 0,
  };

  const billableOrders = new Map<string, number>();
  let expectedPaisa = 0;

  for (const order of orders) {
    if (order.status === "canceled") continue;
    const amt = Math.max(0, Math.round(order.totalPaisa));
    billableOrders.set(order.orderId, (billableOrders.get(order.orderId) ?? 0) + amt);
    expectedPaisa += amt;
  }

  const paidByOrder = new Map<string, number>();
  const seenTrxIds = new Set<string>();
  const duplicateTrxIds = new Set<string>();
  let collectedPaisa = 0;

  for (const pay of payments) {
    const amt = Math.max(0, Math.round(pay.amountPaisa));
    collectedPaisa += amt;
    byMethodPaisa[pay.method] += amt;
    paidByOrder.set(pay.orderId, (paidByOrder.get(pay.orderId) ?? 0) + amt);

    if (pay.trxId && pay.trxId.trim()) {
      const key = `${pay.method}:${pay.trxId.trim().toUpperCase()}`;
      if (seenTrxIds.has(key)) {
        duplicateTrxIds.add(pay.trxId.trim().toUpperCase());
      } else {
        seenTrxIds.add(key);
      }
    }
  }

  const unpaidOrderIds: string[] = [];
  for (const [orderId, due] of billableOrders.entries()) {
    if ((paidByOrder.get(orderId) ?? 0) < due) {
      unpaidOrderIds.push(orderId);
    }
  }

  const variancePaisa = collectedPaisa - expectedPaisa;
  return {
    expectedPaisa,
    collectedPaisa,
    variancePaisa,
    balanced: variancePaisa === 0 && unpaidOrderIds.length === 0 && duplicateTrxIds.size === 0,
    byMethodPaisa,
    unpaidOrderIds: unpaidOrderIds.sort(),
    duplicateTrxIds: Array.from(duplicateTrxIds).sort(),
  };
}
