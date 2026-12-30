/**
 * Shared webhook/cron authentication, phone normalization, email sanitization,
 * and safe URL builders for QRManager notification & scheduler Edge Functions.
 */

/**
 * Constant-time string comparison to prevent timing side-channels on webhook/cron secrets.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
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
 * Verify a webhook/cron request using timing-safe comparison against accepted secrets.
 * @param {Headers | { get(name: string): string | null }} headers
 * @param {{ sharedSecret?: string | null, serviceRoleKey?: string | null }} secrets
 * @returns {boolean}
 */
export function verifyWebhookAuth(headers, secrets = {}) {
  const headerSecret = headers?.get?.("x-webhook-secret") ?? null;
  const authHeader = headers?.get?.("Authorization") ?? headers?.get?.("authorization") ?? "";
  const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;

  const { sharedSecret, serviceRoleKey } = secrets;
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
 * Normalize a Bangladeshi phone number to international E.164 digits without leading '+' (e.g. 8801712345678).
 * Returns null if the number is empty or has invalid length.
 * @param {unknown} rawPhone
 * @returns {string | null}
 */
export function normalizeBdPhone(rawPhone) {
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
 * Strip CR/LF control characters and bound length for email subject headers.
 * @param {unknown} subject
 * @param {number} [maxLength=180]
 * @returns {string}
 */
export function sanitizeEmailSubject(subject, maxLength = 180) {
  return String(subject ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * Build a properly encoded CallMeBot WhatsApp API URL using URLSearchParams.
 * @param {string} normalizedPhone
 * @param {string} message
 * @param {string} apiKey
 * @returns {string}
 */
export function buildCallMeBotUrl(normalizedPhone, message, apiKey) {
  const url = new URL("https://api.callmebot.com/whatsapp.php");
  url.searchParams.set("phone", `+${normalizedPhone}`);
  url.searchParams.set("text", String(message ?? ""));
  url.searchParams.set("apikey", String(apiKey ?? "").trim());
  return url.toString();
}
