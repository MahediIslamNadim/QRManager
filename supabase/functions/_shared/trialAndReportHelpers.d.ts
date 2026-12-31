export declare const FREE_TRIAL_DAYS: number;
export declare const TRIAL_GRACE_DAYS: number;

export function isValidUuid(value: unknown): value is string;
export function timingSafeEqualStr(a: unknown, b: unknown): boolean;
export function verifyCronWebhookAuth(
  headers: Headers | { get(name: string): string | null },
  secrets?: { sharedSecret?: string | null; serviceRoleKey?: string | null },
): boolean;

export interface TrialEligibilityResult {
  eligible: boolean;
  error: string | null;
}

export function evaluateTrialEligibility(
  restaurant: {
    status?: string | null;
    subscription_status?: string | null;
    trial_ends_at?: string | null;
    created_at?: string | null;
  } | null | undefined,
): TrialEligibilityResult;

export function normalizeBdMobile(rawPhone: unknown): string | null;

export interface DailyOrderSummary {
  totalOrders: number;
  cancelledOrders: number;
  totalRevenue: number;
  avgOrder: number;
  validOrderIds: string[];
}

export function summarizeDailyOrders(
  orders?: Array<{ id?: string; total?: number | string | null; status?: string | null }>,
): DailyOrderSummary;

export function buildSafeCallMeBotUrl(
  normalizedPhone: string,
  message: string,
  apiKey: string,
): string;
