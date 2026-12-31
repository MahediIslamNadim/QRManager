/**
 * Restaurant QR table URL builder/parser, integer-paisa precision order pricing
 * calculator (subtotal, discount, service charge, VAT), and Kitchen Order Ticket
 * (KOT) incremental delta engine for QRManager.
 * Zero external dependencies.
 */

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/i;
const TABLE_CODE_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function toPaisa(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function fromPaisa(paisa) {
  return Math.round(paisa) / 100;
}

function parseSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Builds a validated table QR ordering URL. Returns null for unsafe or invalid inputs.
 */
export function buildTableQrUrl(baseUrl, { restaurantSlug, tableCode, token } = {}) {
  const parsedBase = parseSafeHttpUrl(baseUrl);
  if (!parsedBase) return null;

  const slug = typeof restaurantSlug === 'string' ? restaurantSlug.trim().toLowerCase() : '';
  const table = typeof tableCode === 'string' ? tableCode.trim().toUpperCase() : '';
  if (!SLUG_PATTERN.test(slug) || !TABLE_CODE_PATTERN.test(table)) {
    return null;
  }

  const normalizedPath = parsedBase.pathname.endsWith('/')
    ? parsedBase.pathname.slice(0, -1)
    : parsedBase.pathname;
  const url = new URL(parsedBase.origin);
  url.pathname = `${normalizedPath}/menu/${encodeURIComponent(slug)}`;
  url.searchParams.set('table', table);

  if (token !== undefined && token !== null && String(token).trim() !== '') {
    const safeToken = String(token).trim();
    if (!TOKEN_PATTERN.test(safeToken)) {
      return null;
    }
    url.searchParams.set('t', safeToken);
  }

  return url.toString();
}

/**
 * Parses and validates a scanned table QR URL against optional allowedHosts.
 */
export function parseTableQrUrl(rawUrl, options = {}) {
  const parsed = parseSafeHttpUrl(rawUrl);
  if (!parsed) return null;

  if (Array.isArray(options.allowedHosts) && options.allowedHosts.length > 0) {
    const allowed = new Set(options.allowedHosts.map((h) => String(h).trim().toLowerCase()));
    if (!allowed.has(parsed.hostname.toLowerCase())) {
      return null;
    }
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  const menuIdx = segments.lastIndexOf('menu');
  if (menuIdx === -1 || menuIdx + 1 >= segments.length) {
    return null;
  }

  let slug;
  try {
    slug = decodeURIComponent(segments[menuIdx + 1]).trim().toLowerCase();
  } catch {
    return null;
  }

  const table = (parsed.searchParams.get('table') || '').trim().toUpperCase();
  if (!SLUG_PATTERN.test(slug) || !TABLE_CODE_PATTERN.test(table)) {
    return null;
  }

  const rawToken = parsed.searchParams.get('t');
  let token = null;
  if (rawToken !== null && rawToken !== '') {
    const trimmedToken = rawToken.trim();
    if (!TOKEN_PATTERN.test(trimmedToken)) {
      return null;
    }
    token = trimmedToken;
  }

  return {
    restaurantSlug: slug,
    tableCode: table,
    token,
    canonicalUrl: parsed.toString(),
  };
}

/**
 * Computes order totals with integer-paisa precision (no floating-point drift).
 */
export function calculateOrderTotals(items, options = {}) {
  if (!Array.isArray(items)) {
    throw new Error('Order items must be an array');
  }

  const vatPercent = Number.isFinite(Number(options.vatPercent))
    ? Math.max(0, Math.min(100, Number(options.vatPercent)))
    : 0;
  const serviceChargePercent = Number.isFinite(Number(options.serviceChargePercent))
    ? Math.max(0, Math.min(100, Number(options.serviceChargePercent)))
    : 0;
  const currency = typeof options.currency === 'string' && options.currency.trim()
    ? options.currency.trim().toUpperCase()
    : 'BDT';

  let subtotalPaisa = 0;
  let itemCount = 0;
  const normalizedLines = [];

  for (const item of items) {
    const quantity = Number(item?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new Error(`Invalid item quantity for ${item?.name || item?.menuItemId || 'unknown'}`);
    }
    const unitPaisa = toPaisa(item?.unitPrice);
    if (unitPaisa === null) {
      throw new Error(`Invalid unitPrice for ${item?.name || item?.menuItemId || 'unknown'}`);
    }

    let addonsPaisa = 0;
    if (Array.isArray(item?.addons)) {
      for (const addon of item.addons) {
        const addonPaisa = toPaisa(addon?.price ?? 0);
        if (addonPaisa === null) {
          throw new Error(`Invalid addon price for ${addon?.name || 'unknown'}`);
        }
        addonsPaisa += addonPaisa;
      }
    }

    const lineTotalPaisa = (unitPaisa + addonsPaisa) * quantity;
    subtotalPaisa += lineTotalPaisa;
    itemCount += quantity;
    normalizedLines.push({
      menuItemId: String(item?.menuItemId ?? ''),
      name: String(item?.name ?? '').trim(),
      quantity,
      unitPrice: fromPaisa(unitPaisa + addonsPaisa),
      lineTotal: fromPaisa(lineTotalPaisa),
    });
  }

  let discountPaisa = 0;
  if (options.discount && typeof options.discount === 'object') {
    const { type, value } = options.discount;
    const numericVal = Number(value);
    if (Number.isFinite(numericVal) && numericVal > 0) {
      if (type === 'percent') {
        const clampedPct = Math.min(100, numericVal);
        discountPaisa = Math.round((subtotalPaisa * clampedPct) / 100);
      } else if (type === 'fixed') {
        discountPaisa = Math.min(subtotalPaisa, Math.round(numericVal * 100));
      }
    }
  }

  const taxablePaisa = Math.max(0, subtotalPaisa - discountPaisa);
  const serviceChargePaisa = Math.round((taxablePaisa * serviceChargePercent) / 100);
  const vatPaisa = Math.round(((taxablePaisa + serviceChargePaisa) * vatPercent) / 100);
  const grandTotalPaisa = taxablePaisa + serviceChargePaisa + vatPaisa;

  return {
    currency,
    itemCount,
    lines: normalizedLines,
    subtotal: fromPaisa(subtotalPaisa),
    discountAmount: fromPaisa(discountPaisa),
    taxableAmount: fromPaisa(taxablePaisa),
    serviceCharge: fromPaisa(serviceChargePaisa),
    vatAmount: fromPaisa(vatPaisa),
    grandTotal: fromPaisa(grandTotalPaisa),
  };
}

function buildKotItemKey(item) {
  const id = String(item?.menuItemId ?? '').trim();
  const addons = Array.isArray(item?.addons)
    ? item.addons
        .map((a) => String(a?.name ?? a ?? '').trim().toLowerCase())
        .filter(Boolean)
        .sort()
        .join('|')
    : '';
  const notes = String(item?.notes ?? '').trim().toLowerCase();
  return `${id}::${addons}::${notes}`;
}

/**
 * Computes incremental Kitchen Order Ticket (KOT) changes between a previously
 * printed table order and an updated order so kitchen staff only prepare diffs.
 */
export function computeKotDelta(previousItems = [], nextItems = []) {
  const prevMap = new Map();
  for (const item of Array.isArray(previousItems) ? previousItems : []) {
    const qty = Number(item?.quantity) || 0;
    if (qty <= 0) continue;
    const key = buildKotItemKey(item);
    const existing = prevMap.get(key);
    if (existing) {
      existing.quantity += qty;
    } else {
      prevMap.set(key, { ...item, quantity: qty });
    }
  }

  const nextMap = new Map();
  for (const item of Array.isArray(nextItems) ? nextItems : []) {
    const qty = Number(item?.quantity) || 0;
    if (qty <= 0) continue;
    const key = buildKotItemKey(item);
    const existing = nextMap.get(key);
    if (existing) {
      existing.quantity += qty;
    } else {
      nextMap.set(key, { ...item, quantity: qty });
    }
  }

  const added = [];
  const increased = [];
  const decreased = [];
  const removed = [];

  for (const [key, nextItem] of nextMap.entries()) {
    const prevItem = prevMap.get(key);
    if (!prevItem) {
      added.push({ ...nextItem, delta: nextItem.quantity });
    } else if (nextItem.quantity > prevItem.quantity) {
      increased.push({
        ...nextItem,
        previousQuantity: prevItem.quantity,
        delta: nextItem.quantity - prevItem.quantity,
      });
    } else if (nextItem.quantity < prevItem.quantity) {
      decreased.push({
        ...nextItem,
        previousQuantity: prevItem.quantity,
        delta: nextItem.quantity - prevItem.quantity,
      });
    }
  }

  for (const [key, prevItem] of prevMap.entries()) {
    if (!nextMap.has(key)) {
      removed.push({ ...prevItem, delta: -prevItem.quantity });
    }
  }

  return {
    hasChanges:
      added.length > 0 || increased.length > 0 || decreased.length > 0 || removed.length > 0,
    added,
    increased,
    decreased,
    removed,
  };
}
