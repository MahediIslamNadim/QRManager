export function timingSafeEqualStr(a: unknown, b: unknown): boolean;

export function verifyWebhookAuth(
  headers: Headers | { get(name: string): string | null },
  secrets?: { sharedSecret?: string | null; serviceRoleKey?: string | null }
): boolean;

export function normalizeBdPhone(rawPhone: unknown): string | null;

export function sanitizeEmailSubject(subject: unknown, maxLength?: number): string;

export function buildCallMeBotUrl(
  normalizedPhone: string,
  message: string,
  apiKey: string
): string;
