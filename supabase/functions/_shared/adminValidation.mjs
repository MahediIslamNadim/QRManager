/**
 * Shared validation helpers for admin/staff and payment-redirect Edge Functions.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TRAN_ID_RE = /^[A-Za-z0-9_-]{4,100}$/;

export const ALLOWED_STAFF_ROLES = Object.freeze(["admin", "waiter", "kitchen"]);

export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !EMAIL_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function validateStaffPassword(value) {
  if (typeof value !== "string") return false;
  return value.length >= 8 && value.length <= 128;
}

export function sanitizeProfileField(value, maxLength = 120) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLength);
}

export function validateStaffAction(action) {
  if (action === undefined || action === null || action === "add") {
    return "add";
  }
  if (action === "remove") {
    return "remove";
  }
  return null;
}

export function sanitizeTranId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!TRAN_ID_RE.test(trimmed)) return null;
  return trimmed;
}

export function buildSafePaymentRedirectUrl(appBaseUrl, status, params = {}) {
  const fallback = "https://qrmanager.app";
  let base = fallback;
  if (typeof appBaseUrl === "string" && appBaseUrl.trim()) {
    try {
      const parsed = new URL(appBaseUrl.trim());
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        base = parsed.origin;
      }
    } catch {
      base = fallback;
    }
  }

  const url = new URL("/payment/result", base);
  url.searchParams.set("status", String(status || "failed"));
  for (const [key, value] of Object.entries(params || {})) {
    if (typeof value === "string" && value.trim()) {
      url.searchParams.set(key, value.trim());
    }
  }
  return url.toString();
}
