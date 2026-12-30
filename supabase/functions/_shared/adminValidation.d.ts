export declare const ALLOWED_STAFF_ROLES: readonly ["admin", "waiter", "kitchen"];
export type StaffRole = (typeof ALLOWED_STAFF_ROLES)[number];

export function isValidUuid(value: unknown): value is string;
export function normalizeEmail(value: unknown): string | null;
export function validateStaffPassword(value: unknown): value is string;
export function sanitizeProfileField(value: unknown, maxLength?: number): string | null;
export function validateStaffAction(action: unknown): "add" | "remove" | null;
export function sanitizeTranId(value: unknown): string | null;
export function buildSafePaymentRedirectUrl(
  appBaseUrl: string | undefined,
  status: string,
  params?: Record<string, string | undefined>,
): string;
