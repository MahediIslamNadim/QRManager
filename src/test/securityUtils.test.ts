import { describe, expect, it } from "vitest";
import { escapeCSV } from "@/utils/exportOrdersCSV";
import { generateInvoiceHTML } from "@/lib/generateInvoice";

describe("escapeCSV", () => {
  it("neutralizes spreadsheet formula injection prefixes", () => {
    expect(escapeCSV("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(escapeCSV("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(escapeCSV("-2+3")).toBe("'-2+3");
    expect(escapeCSV("@SUM(1+1)")).toBe("'@SUM(1+1)");
  });

  it("quotes commas, quotes, and newlines safely", () => {
    expect(escapeCSV('Biriyani, "Special"')).toBe('"Biriyani, ""Special"""');
    expect(escapeCSV("Line1\r\nLine2")).toBe('"Line1\r\nLine2"');
  });

  it("preserves numeric totals and nullish values", () => {
    expect(escapeCSV(450)).toBe("450");
    expect(escapeCSV(null)).toBe("");
    expect(escapeCSV(undefined)).toBe("");
  });
});

describe("generateInvoiceHTML", () => {
  it("escapes HTML special characters to prevent XSS", () => {
    const html = generateInvoiceHTML({
      invoiceNumber: 'INV-<script>alert(1)</script>',
      date: new Date("2026-04-01T00:00:00Z"),
      businessName: '<img src=x onerror=alert(1)> Cafe',
      businessAddress: 'Sylhet & <b>Zindabazar</b>',
      tier: "starter",
      billingCycle: "monthly",
      amount: 1499,
      paymentMethod: "bKash",
      transactionId: 'TXN"<script>',
      status: "paid",
    });

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(1)>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; Cafe");
    expect(html).toContain("Monthly Subscription");
  });
});
