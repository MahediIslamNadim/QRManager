/**
 * Deterministic multi-tenant subscription entitlement, grace-period, and quota engine
 * for QRManager restaurant SaaS tiers.
 */

export type SubscriptionTier = "trial" | "starter" | "growth" | "enterprise";
export type AccessMode = "full" | "read_only_grace" | "suspended";
export type QuotaResource = "tables" | "menuItems" | "staff";

export interface TierEntitlements {
  maxTables: number;
  maxMenuItems: number;
  maxStaff: number;
  aiInsightsEnabled: boolean;
  customBrandingEnabled: boolean;
  whatsappAlertsEnabled: boolean;
}

export const TIER_ENTITLEMENTS: Record<SubscriptionTier, TierEntitlements> = {
  trial: {
    maxTables: 10,
    maxMenuItems: 60,
    maxStaff: 3,
    aiInsightsEnabled: true,
    customBrandingEnabled: false,
    whatsappAlertsEnabled: false,
  },
  starter: {
    maxTables: 20,
    maxMenuItems: 150,
    maxStaff: 6,
    aiInsightsEnabled: false,
    customBrandingEnabled: false,
    whatsappAlertsEnabled: true,
  },
  growth: {
    maxTables: 60,
    maxMenuItems: 500,
    maxStaff: 20,
    aiInsightsEnabled: true,
    customBrandingEnabled: true,
    whatsappAlertsEnabled: true,
  },
  enterprise: {
    maxTables: 500,
    maxMenuItems: 5000,
    maxStaff: 200,
    aiInsightsEnabled: true,
    customBrandingEnabled: true,
    whatsappAlertsEnabled: true,
  },
};

export interface SubscriptionSnapshot {
  tier: SubscriptionTier;
  status: "active" | "trialing" | "past_due" | "canceled";
  expiresAtIso: string;
  graceDays?: number;
}

export interface AccessEvaluation {
  mode: AccessMode;
  canCreateOrder: boolean;
  canEditMenu: boolean;
  canManageStaff: boolean;
  daysRemaining: number;
  graceDaysRemaining: number;
  entitlements: TierEntitlements;
  bannerMessage: string | null;
}

const MS_PER_DAY = 86_400_000;

export function evaluateSubscriptionAccess(
  snapshot: SubscriptionSnapshot,
  nowMs: number = Date.now()
): AccessEvaluation {
  const entitlements = TIER_ENTITLEMENTS[snapshot.tier];
  const graceDays = Math.max(0, Math.min(30, Math.floor(snapshot.graceDays ?? 3)));
  const expiresMs = Date.parse(snapshot.expiresAtIso);

  if (!Number.isFinite(expiresMs) || snapshot.status === "canceled") {
    return {
      mode: "suspended",
      canCreateOrder: false,
      canEditMenu: false,
      canManageStaff: false,
      daysRemaining: 0,
      graceDaysRemaining: 0,
      entitlements,
      bannerMessage: "Subscription is inactive. Please renew to resume restaurant ordering.",
    };
  }

  if (nowMs <= expiresMs && snapshot.status !== "past_due") {
    const daysRemaining = Math.max(0, Math.ceil((expiresMs - nowMs) / MS_PER_DAY));
    const bannerMessage =
      daysRemaining <= 3
        ? `Subscription expires in ${daysRemaining} day(s). Renew soon to avoid interruption.`
        : null;
    return {
      mode: "full",
      canCreateOrder: true,
      canEditMenu: true,
      canManageStaff: true,
      daysRemaining,
      graceDaysRemaining: graceDays,
      entitlements,
      bannerMessage,
    };
  }

  const graceEndsMs = expiresMs + graceDays * MS_PER_DAY;
  if (nowMs <= graceEndsMs) {
    const graceDaysRemaining = Math.max(1, Math.ceil((graceEndsMs - nowMs) / MS_PER_DAY));
    return {
      mode: "read_only_grace",
      canCreateOrder: true, // Keep dining service running during grace window
      canEditMenu: false,
      canManageStaff: false,
      daysRemaining: 0,
      graceDaysRemaining,
      entitlements,
      bannerMessage: `Grace period active (${graceDaysRemaining} day(s) left). Menu/staff edits are paused until renewal.`,
    };
  }

  return {
    mode: "suspended",
    canCreateOrder: false,
    canEditMenu: false,
    canManageStaff: false,
    daysRemaining: 0,
    graceDaysRemaining: 0,
    entitlements,
    bannerMessage: "Subscription and grace period have expired. Renew to reactivate QR ordering.",
  };
}

export interface QuotaCheckResult {
  allowed: boolean;
  limit: number;
  projectedCount: number;
  remaining: number;
  reason: string | null;
}

export function checkQuotaAllowance(
  tier: SubscriptionTier,
  resource: QuotaResource,
  currentCount: number,
  delta: number = 1
): QuotaCheckResult {
  const ent = TIER_ENTITLEMENTS[tier];
  const limit =
    resource === "tables"
      ? ent.maxTables
      : resource === "menuItems"
      ? ent.maxMenuItems
      : ent.maxStaff;

  const safeCurrent = Math.max(0, Math.floor(currentCount));
  const safeDelta = Math.max(0, Math.floor(delta));
  const projectedCount = safeCurrent + safeDelta;
  const allowed = projectedCount <= limit;

  return {
    allowed,
    limit,
    projectedCount,
    remaining: Math.max(0, limit - safeCurrent),
    reason: allowed
      ? null
      : `${tier} plan allows up to ${limit} ${resource} (requested ${projectedCount}).`,
  };
}
