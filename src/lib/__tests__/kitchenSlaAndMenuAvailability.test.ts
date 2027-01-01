import { describe, expect, it } from "vitest";
import {
  evaluateKitchenTicket,
  evaluateMenuItemAvailability,
  getDhakaMinuteOfDay,
  summarizeKitchenQueue,
} from "../kitchenSlaAndMenuAvailability";

describe("Kitchen SLA Monitor", () => {
  const baseMs = Date.parse("2027-01-02T06:00:00Z"); // 12:00 PM Asia/Dhaka

  it("classifies on_track, warning, overdue, and completed tickets accurately", () => {
    const onTrack = evaluateKitchenTicket(
      { id: "T1", tableNumber: "A1", station: "bar", category: "beverage", status: "queued", createdAtMs: baseMs - 2 * 60_000 },
      baseMs
    );
    expect(onTrack.slaState).toBe("on_track");

    const warning = evaluateKitchenTicket(
      { id: "T2", tableNumber: "A2", station: "wok", category: "appetizer", status: "preparing", createdAtMs: baseMs - 8 * 60_000 },
      baseMs
    );
    expect(warning.slaState).toBe("warning");

    const overdue = evaluateKitchenTicket(
      { id: "T3", tableNumber: "B1", station: "grill", category: "grill", status: "preparing", createdAtMs: baseMs - 30 * 60_000 },
      baseMs
    );
    expect(overdue.slaState).toBe("overdue");
    expect(overdue.remainingMinutes).toBe(-5);

    const served = evaluateKitchenTicket(
      { id: "T4", tableNumber: "B2", station: "grill", category: "grill", status: "served", createdAtMs: baseMs - 40 * 60_000 },
      baseMs
    );
    expect(served.slaState).toBe("completed");
  });

  it("prioritizes overdue tickets first and identifies busiest station", () => {
    const summary = summarizeKitchenQueue(
      [
        { id: "T1", tableNumber: "1", station: "bar", category: "beverage", status: "queued", createdAtMs: baseMs - 1 * 60_000 },
        { id: "T2", tableNumber: "2", station: "grill", category: "grill", status: "preparing", createdAtMs: baseMs - 28 * 60_000 },
        { id: "T3", tableNumber: "3", station: "grill", category: "main", status: "preparing", createdAtMs: baseMs - 16 * 60_000 },
      ],
      baseMs
    );

    expect(summary.activeTickets).toBe(3);
    expect(summary.overdueCount).toBe(1);
    expect(summary.warningCount).toBe(1);
    expect(summary.onTrackCount).toBe(1);
    expect(summary.busiestStation).toBe("grill");
    expect(summary.prioritizedTickets[0].id).toBe("T2");
  });
});

describe("Menu Schedule & Stock Availability (Asia/Dhaka)", () => {
  const dhakaNoonMs = Date.parse("2027-01-02T06:00:00Z"); // 12:00 BST = 720 min

  it("computes Asia/Dhaka minute of day correctly", () => {
    expect(getDhakaMinuteOfDay(dhakaNoonMs)).toBe(720);
  });

  it("handles manual override, sold_out, outside_hours, low_stock, and overnight windows", () => {
    expect(
      evaluateMenuItemAvailability({ id: "M1", name: "Kacchi", isManuallyUnavailable: true }, dhakaNoonMs).status
    ).toBe("unavailable");

    expect(
      evaluateMenuItemAvailability({ id: "M2", name: "Borhani", remainingStock: 0 }, dhakaNoonMs).status
    ).toBe("sold_out");

    expect(
      evaluateMenuItemAvailability(
        { id: "M3", name: "Paratha Breakfast", availableWindows: [{ startMinute: 420, endMinute: 660 }] },
        dhakaNoonMs
      ).status
    ).toBe("outside_hours");

    const low = evaluateMenuItemAvailability(
      { id: "M4", name: "Mutton Tehari", remainingStock: 3, lowStockThreshold: 5 },
      dhakaNoonMs
    );
    expect(low.orderable).toBe(true);
    expect(low.status).toBe("low_stock");

    const dhakaMidnightMs = Date.parse("2027-01-01T18:30:00Z"); // 00:30 BST
    const lateNight = evaluateMenuItemAvailability(
      { id: "M5", name: "Late Night Kebab", availableWindows: [{ startMinute: 1260, endMinute: 120 }] },
      dhakaMidnightMs
    );
    expect(lateNight.orderable).toBe(true);
    expect(lateNight.status).toBe("available");
  });
});
