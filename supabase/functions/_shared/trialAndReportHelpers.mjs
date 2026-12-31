/**
 * Shared validation, trial-eligibility, timing-safe webhook auth,
 * BD phone normalization, daily sales aggregation, and safe CallMeBot URL
 * helpers for activate-trial and daily-report Edge Functions.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const FREE_TRIAL_DAYS = 14;
export const TRIAL_GRACE_DAYS = 2;
const DAY_MS = 86_400_000;
const EXCLUDED_REVENUE_STATUSES = new Set(["cancelled", "canceled", "rejected", "failed"]);

export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

/**
 * Constant-time string comparison to prevent timing side-channels on secrets.
 */
export function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length === 0 || b.length === 0) {
    return false;
  }
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

/**
 * Verifies cron/webhook auth using timing-safe comparison against sharedSecret or serviceRoleKey.
 */
export function verifyCronWebhookAuth(headers, { sharedSecret, serviceRoleKey } = {}) {
  const headerSecret = headers?.get?.("x-webhook-secret") ?? null;
  const authHeader = headers?.get?.("Authorization") ?? headers?.get?.("authorization") ?? "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

  if (sharedSecret) {
    if (timingSafeEqualStr(headerSecret, sharedSecret)) return true;
    if (timingSafeEqualStr(bearerToken, sharedSecret)) return true;
  }
  if (serviceRoleKey && timingSafeEqualStr(bearerToken, serviceRoleKey)) {
    return true;
  }
  return false;
}

/**
 * Evaluates whether an inactive/expired restaurant is eligible for a one-time trial reactivation.
 */
export function evaluateTrialEligibility(restaurant) {
  if (!restaurant || typeof restaurant !== "object") {
    return { eligible: false, error: "Restaurant not found" };
  }

  const status = String(restaurant.status ?? "").toLowerCase();
  const subStatus = String(restaurant.subscription_status ?? "").toLowerCase();

  if (status === "active_paid" || subStatus === "active") {
    return { eligible: false, error: "Active paid restaurants cannot activate a free trial" };
  }

  if (status !== "inactive" && subStatus !== "expired") {
    return { eligible: false, error: "Restaurant is not inactive; trial cannot be granted" };
  }

  if (restaurant.trial_ends_at && restaurant.created_at) {
    const createdAt = Date.parse(String(restaurant.created_at));
    const trialEndsAt = Date.parse(String(restaurant.trial_ends_at));
    if (!Number.isFinite(createdAt) || !Number.isFinite(trialEndsAt)) {
      return { eligible: false, error: "Invalid trial metadata on restaurant record" };
    }
    const initialGrantCutoff = createdAt + (FREE_TRIAL_DAYS + TRIAL_GRACE_DAYS) * DAY_MS;
    if (trialEndsAt > initialGrantCutoff) {
      return {
        eligible: false,
        error: "Trial has already been reactivated once. Please choose a paid plan.",
      };
    }
  }

  return { eligible: true, error: null };
}

/**
 * Normalizes Bangladeshi mobile numbers to E.164 digits without leading '+' (e.g. 8801712345678).
 */
export function normalizeBdMobile(rawPhone) {
  if (typeof rawPhone !== "string") return null;
  let digits = rawPhone.replace(/\D/g, "");
  if (!digits) return null;

  if (digits.startsWith("00880")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("01") && digits.length === 11) {
    digits = `88${digits}`;
  } else if (digits.startsWith("1") && digits.length === 10) {
    digits = `880${digits}`;
  }

  if (!/^8801[3-9]\d{8}$/.test(digits)) {
    return null;
  }
  return digits;
}

/**
 * Aggregates daily orders, excluding cancelled/rejected/failed orders from revenue totals.
 */
export function summarizeDailyOrders(orders = []) {
  const validOrders = [];
  let cancelledOrders = 0;
  let totalRevenue = 0;

  for (const order of Array.isArray(orders) ? orders : []) {
    if (!order || typeof order !== "object") continue;
    const status = String(order.status ?? "").trim().toLowerCase();
    if (EXCLUDED_REVENUE_STATUSES.has(status)) {
      cancelledOrders += 1;
      continue;
    }
    const amount = Number(order.total ?? 0);
    if (Number.isFinite(amount) && amount > 0) {
      totalRevenue += amount;
    }
    validOrders.push(order);
  }

  const totalOrders = validOrders.length;
  const avgOrder = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

  return {
    totalOrders,
    cancelledOrders,
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    avgOrder,
    validOrderIds: validOrders
      .map((o) => o.id)
      .filter((id) => typeof id === "string" && id.trim().length > 0),
  };
}

/**
 * Builds a properly encoded CallMeBot WhatsApp API URL using URLSearchParams.
 */
export function buildSafeCallMeBotUrl(normalizedPhone, message, apiKey) {
  const url = new URL("https://api.callmebot.com/whatsapp.php");
  url.searchParams.set("phone", `+${normalizedPhone}`);
  url.searchParams.set("text", String(message ?? ""));
  url.searchParams.set("apikey", String(apiKey ?? "").trim());
  return url.toString();
}
