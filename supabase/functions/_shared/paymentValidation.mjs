export const PLAN_MIN_AMOUNTS = Object.freeze({
  medium_smart: 9590,
  high_smart: 19190,
});

/**
 * Validates that a manual/gateway payment amount is finite and meets the plan minimum.
 * @param {string} plan
 * @param {unknown} rawAmount
 * @returns {{ ok: true, amount: number } | { ok: false, error: string }}
 */
export function validatePlanAmount(plan, rawAmount) {
  const minAmount = PLAN_MIN_AMOUNTS[plan];
  if (!minAmount) {
    return { ok: false, error: `Unknown plan: ${plan}` };
  }
  const amount = typeof rawAmount === "number" ? rawAmount : Number(rawAmount);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: "Payment amount must be a positive finite number" };
  }
  if (amount < minAmount) {
    return {
      ok: false,
      error: `Amount for ${plan} must be at least ${minAmount} BDT`,
    };
  }
  return { ok: true, amount };
}

/**
 * Verifies an SSLCommerz validator API response against the expected transaction.
 * Checks status, exact tran_id (when present), finite amount within tolerance, and currency.
 * @param {Record<string, any>} validation
 * @param {{ tran_id: string, amount: number, currency?: string }} expectedTxn
 * @returns {{ valid: boolean, reason: string }}
 */
export function isSslValidationMatch(validation, expectedTxn) {
  if (!validation || typeof validation !== "object") {
    return { valid: false, reason: "missing_validation_payload" };
  }
  const status = String(validation.status ?? "").toUpperCase();
  if (status !== "VALID" && status !== "VALIDATED") {
    return { valid: false, reason: `invalid_status:${status || "empty"}` };
  }

  if (validation.tran_id && String(validation.tran_id) !== String(expectedTxn.tran_id)) {
    return { valid: false, reason: "tran_id_mismatch" };
  }

  const expectedCurrency = String(expectedTxn.currency ?? "BDT").toUpperCase();
  if (validation.currency && String(validation.currency).toUpperCase() !== expectedCurrency) {
    return { valid: false, reason: `currency_mismatch:${validation.currency}` };
  }

  const validatedAmount = Number.parseFloat(String(validation.amount ?? ""));
  const expectedAmount = Number(expectedTxn.amount);
  if (!Number.isFinite(validatedAmount) || !Number.isFinite(expectedAmount)) {
    return { valid: false, reason: "invalid_amount" };
  }
  if (Math.abs(validatedAmount - expectedAmount) >= 1) {
    return { valid: false, reason: `amount_mismatch:${validatedAmount}!=${expectedAmount}` };
  }

  return { valid: true, reason: "ok" };
}

/**
 * Builds an encoded SSLCommerz validation URL to prevent query parameter injection.
 * @param {string} baseUrl
 * @param {string} valId
 * @param {string} storeId
 * @param {string} storePass
 * @returns {string}
 */
export function buildSslValidationUrl(baseUrl, valId, storeId, storePass) {
  const url = new URL(baseUrl);
  url.searchParams.set("val_id", valId);
  url.searchParams.set("store_id", storeId);
  url.searchParams.set("store_passwd", storePass);
  url.searchParams.set("format", "json");
  return url.toString();
}
