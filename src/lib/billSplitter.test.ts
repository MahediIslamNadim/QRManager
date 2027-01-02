import { describe, expect, it } from "vitest";
import { splitBillBySeat, splitBillEqually } from "./billSplitter";

describe("billSplitter", () => {
  it("splits integer paisa equally with exact remainder conservation", () => {
    const shares = splitBillEqually(100_000, 3); // 1000.00 BDT across 3 diners
    expect(shares).toEqual([33_334, 33_333, 33_333]);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100_000);
  });

  it("allocates VAT, service charge, and discount proportionally with zero drift", () => {
    const res = splitBillBySeat({
      items: [
        { seatId: "Seat-A", name: "Kacchi Biryani", unitPricePaisa: 35_000, quantity: 1 },
        { seatId: "Seat-B", name: "Chicken Grill", unitPricePaisa: 25_000, quantity: 1 },
        { seatId: "Seat-C", name: "Borhani", unitPricePaisa: 10_000, quantity: 1 },
      ],
      discountPaisa: 5_000,
      serviceChargePct: 10,
      vatRatePct: 5,
    });

    expect(res.subtotalPaisa).toBe(70_000);
    expect(res.discountPaisa).toBe(5_000);
    expect(res.serviceChargePaisa).toBe(6_500);
    expect(res.vatPaisa).toBe(3_575);
    expect(res.grandTotalPaisa).toBe(75_075);

    const sumSeats = res.seats.reduce((acc, s) => acc + s.totalPaisa, 0);
    expect(sumSeats).toBe(res.grandTotalPaisa);
    expect(res.seats[0].totalPaisa).toBeGreaterThan(res.seats[1].totalPaisa);
    expect(res.seats[1].totalPaisa).toBeGreaterThan(res.seats[2].totalPaisa);
  });

  it("rejects invalid diner counts", () => {
    expect(() => splitBillEqually(1000, 0)).toThrow(RangeError);
    expect(() => splitBillEqually(-10, 2)).toThrow(RangeError);
  });
});
