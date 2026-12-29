export declare const PLAN_MIN_AMOUNTS: Readonly<Record<string, number>>;

export type AmountValidationResult =
  | { ok: true; amount: number }
  | { ok: false; error: string };

export function validatePlanAmount(
  plan: string,
  rawAmount: unknown
): AmountValidationResult;

export interface SslValidationMatchResult {
  valid: boolean;
  reason: string;
}

export function isSslValidationMatch(
  validation: Record<string, any> | null | undefined,
  expectedTxn: { tran_id: string; amount: number; currency?: string }
): SslValidationMatchResult;

export function buildSslValidationUrl(
  baseUrl: string,
  valId: string,
  storeId: string,
  storePass: string
): string;
