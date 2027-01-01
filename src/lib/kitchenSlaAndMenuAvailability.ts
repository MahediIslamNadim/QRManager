/**
 * Kitchen Display SLA Monitor & Menu Availability Engine for QRManager.
 *
 * Pure, zero-dependency domain utilities for:
 *  1. Evaluating kitchen order ticket wait times against per-category prep SLAs,
 *     prioritizing overdue tickets, and summarizing station bottlenecks.
 *  2. Computing live menu item availability from Asia/Dhaka (UTC+6) meal windows,
 *     stock counters, low-stock thresholds, and manual 86'd overrides.
 */

export type KitchenTicketStatus = "queued" | "preparing" | "ready" | "served" | "cancelled";

export type SlaState = "on_track" | "warning" | "overdue" | "completed";

export interface KitchenTicket {
  id: string;
  tableNumber: string;
  station: string;
  category: string;
  status: KitchenTicketStatus;
  createdAtMs: number;
  customSlaMinutes?: number;
}

export interface EvaluatedKitchenTicket extends KitchenTicket {
  elapsedMinutes: number;
  slaMinutes: number;
  remainingMinutes: number;
  slaState: SlaState;
}

export interface KitchenHealthSummary {
  activeTickets: number;
  onTrackCount: number;
  warningCount: number;
  overdueCount: number;
  averageWaitMinutes: number;
  busiestStation: string | null;
  prioritizedTickets: EvaluatedKitchenTicket[];
}

export const DEFAULT_CATEGORY_SLA_MINUTES: Record<string, number> = {
  beverage: 5,
  dessert: 8,
  appetizer: 10,
  snack: 10,
  main: 20,
  biryani: 15,
  grill: 25,
  default: 15,
};

export function resolveSlaMinutes(category: string, customSlaMinutes?: number): number {
  if (typeof customSlaMinutes === "number" && Number.isFinite(customSlaMinutes) && customSlaMinutes > 0) {
    return Math.round(customSlaMinutes);
  }
  const key = (category || "").trim().toLowerCase();
  return DEFAULT_CATEGORY_SLA_MINUTES[key] ?? DEFAULT_CATEGORY_SLA_MINUTES.default;
}

export function evaluateKitchenTicket(
  ticket: KitchenTicket,
  nowMs: number = Date.now(),
  warningThresholdRatio = 0.75
): EvaluatedKitchenTicket {
  const slaMinutes = resolveSlaMinutes(ticket.category, ticket.customSlaMinutes);
  const elapsedMinutes = Math.max(0, Number(((nowMs - ticket.createdAtMs) / 60_000).toFixed(1)));
  const remainingMinutes = Number((slaMinutes - elapsedMinutes).toFixed(1));

  if (ticket.status === "ready" || ticket.status === "served" || ticket.status === "cancelled") {
    return { ...ticket, elapsedMinutes, slaMinutes, remainingMinutes, slaState: "completed" };
  }

  let slaState: SlaState = "on_track";
  if (elapsedMinutes > slaMinutes) {
    slaState = "overdue";
  } else if (elapsedMinutes >= slaMinutes * warningThresholdRatio) {
    slaState = "warning";
  }

  return { ...ticket, elapsedMinutes, slaMinutes, remainingMinutes, slaState };
}

const SLA_PRIORITY_RANK: Record<SlaState, number> = {
  overdue: 0,
  warning: 1,
  on_track: 2,
  completed: 3,
};

export function summarizeKitchenQueue(
  tickets: KitchenTicket[],
  nowMs: number = Date.now()
): KitchenHealthSummary {
  const evaluated = tickets.map((t) => evaluateKitchenTicket(t, nowMs));
  const active = evaluated.filter((t) => t.slaState !== "completed");

  const stationCounts = new Map<string, number>();
  let onTrackCount = 0;
  let warningCount = 0;
  let overdueCount = 0;
  let waitSum = 0;

  for (const t of active) {
    waitSum += t.elapsedMinutes;
    if (t.slaState === "overdue") overdueCount += 1;
    else if (t.slaState === "warning") warningCount += 1;
    else onTrackCount += 1;

    const st = (t.station || "general").trim().toLowerCase();
    stationCounts.set(st, (stationCounts.get(st) ?? 0) + 1);
  }

  let busiestStation: string | null = null;
  let maxCount = 0;
  for (const [station, count] of stationCounts.entries()) {
    if (count > maxCount) {
      maxCount = count;
      busiestStation = station;
    }
  }

  const prioritizedTickets = [...active].sort((a, b) => {
    const rankDiff = SLA_PRIORITY_RANK[a.slaState] - SLA_PRIORITY_RANK[b.slaState];
    if (rankDiff !== 0) return rankDiff;
    return a.remainingMinutes - b.remainingMinutes;
  });

  return {
    activeTickets: active.length,
    onTrackCount,
    warningCount,
    overdueCount,
    averageWaitMinutes: active.length ? Number((waitSum / active.length).toFixed(1)) : 0,
    busiestStation,
    prioritizedTickets,
  };
}

// ---------------------------------------------------------------------------
// Menu Schedule & Stock Availability (Asia/Dhaka UTC+6)
// ---------------------------------------------------------------------------

export interface MenuTimeWindow {
  /** Start minute of day in local time (0..1439), e.g., 7:00 => 420 */
  startMinute: number;
  /** End minute of day in local time (0..1439), e.g., 11:30 => 690 */
  endMinute: number;
}

export interface MenuItemAvailabilityInput {
  id: string;
  name: string;
  isManuallyUnavailable?: boolean;
  /** Null/undefined means unlimited stock */
  remainingStock?: number | null;
  lowStockThreshold?: number;
  availableWindows?: MenuTimeWindow[];
}

export type AvailabilityStatus =
  | "available"
  | "low_stock"
  | "sold_out"
  | "outside_hours"
  | "unavailable";

export interface MenuItemAvailabilityResult {
  id: string;
  name: string;
  orderable: boolean;
  status: AvailabilityStatus;
  reason: string;
}

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

export function getDhakaMinuteOfDay(nowMs: number = Date.now()): number {
  const shifted = new Date(nowMs + DHAKA_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function isMinuteInWindow(minuteOfDay: number, window: MenuTimeWindow): boolean {
  if (window.startMinute <= window.endMinute) {
    return minuteOfDay >= window.startMinute && minuteOfDay <= window.endMinute;
  }
  // Overnight window (e.g., 21:00 to 02:00)
  return minuteOfDay >= window.startMinute || minuteOfDay <= window.endMinute;
}

export function evaluateMenuItemAvailability(
  item: MenuItemAvailabilityInput,
  nowMs: number = Date.now()
): MenuItemAvailabilityResult {
  if (item.isManuallyUnavailable) {
    return {
      id: item.id,
      name: item.name,
      orderable: false,
      status: "unavailable",
      reason: "Temporarily marked unavailable by kitchen.",
    };
  }

  if (typeof item.remainingStock === "number" && item.remainingStock <= 0) {
    return {
      id: item.id,
      name: item.name,
      orderable: false,
      status: "sold_out",
      reason: "Sold out for today.",
    };
  }

  if (item.availableWindows && item.availableWindows.length > 0) {
    const minute = getDhakaMinuteOfDay(nowMs);
    const inAny = item.availableWindows.some((w) => isMinuteInWindow(minute, w));
    if (!inAny) {
      return {
        id: item.id,
        name: item.name,
        orderable: false,
        status: "outside_hours",
        reason: "Not served during the current meal window.",
      };
    }
  }

  const threshold = item.lowStockThreshold ?? 5;
  if (typeof item.remainingStock === "number" && item.remainingStock <= threshold) {
    return {
      id: item.id,
      name: item.name,
      orderable: true,
      status: "low_stock",
      reason: `Only ${item.remainingStock} left.`,
    };
  }

  return {
    id: item.id,
    name: item.name,
    orderable: true,
    status: "available",
    reason: "Available to order.",
  };
}
