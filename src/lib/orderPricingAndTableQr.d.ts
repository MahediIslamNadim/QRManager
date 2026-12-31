export interface TableQrOptions {
  restaurantSlug: string;
  tableCode: string;
  token?: string | null;
}

export interface ParsedTableQr {
  restaurantSlug: string;
  tableCode: string;
  token: string | null;
  canonicalUrl: string;
}

export interface OrderAddonInput {
  name?: string;
  price?: number;
}

export interface OrderItemInput {
  menuItemId: string;
  name?: string;
  quantity: number;
  unitPrice: number;
  addons?: OrderAddonInput[];
  notes?: string;
}

export interface OrderPricingOptions {
  vatPercent?: number;
  serviceChargePercent?: number;
  currency?: string;
  discount?: {
    type: 'percent' | 'fixed';
    value: number;
  } | null;
}

export interface OrderTotalsResult {
  currency: string;
  itemCount: number;
  lines: Array<{
    menuItemId: string;
    name: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discountAmount: number;
  taxableAmount: number;
  serviceCharge: number;
  vatAmount: number;
  grandTotal: number;
}

export interface KotDeltaItem extends OrderItemInput {
  delta: number;
  previousQuantity?: number;
}

export interface KotDeltaResult {
  hasChanges: boolean;
  added: KotDeltaItem[];
  increased: KotDeltaItem[];
  decreased: KotDeltaItem[];
  removed: KotDeltaItem[];
}

export function buildTableQrUrl(
  baseUrl: string,
  options: TableQrOptions
): string | null;

export function parseTableQrUrl(
  rawUrl: string,
  options?: { allowedHosts?: string[] }
): ParsedTableQr | null;

export function calculateOrderTotals(
  items: OrderItemInput[],
  options?: OrderPricingOptions
): OrderTotalsResult;

export function computeKotDelta(
  previousItems?: OrderItemInput[],
  nextItems?: OrderItemInput[]
): KotDeltaResult;
