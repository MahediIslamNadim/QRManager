import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const TMP_OUT = path.join(ROOT, ".test-build");
const TSC_BIN =
  process.env.TSC_BIN ||
  path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");

fs.rmSync(TMP_OUT, { recursive: true, force: true });
execFileSync(
  TSC_BIN,
  [
    "--ignoreConfig",
    "--outDir",
    TMP_OUT,
    "--target",
    "es2020",
    "--module",
    "esnext",
    "--strict",
    path.join(ROOT, "src/lib/subscriptionEntitlements.ts"),
    path.join(ROOT, "src/lib/bdPaymentReconciliation.ts"),
  ],
  { stdio: "inherit" }
);

const entitlements = await import(pathToFileURL(path.join(TMP_OUT, "subscriptionEntitlements.js")).href);
const recon = await import(pathToFileURL(path.join(TMP_OUT, "bdPaymentReconciliation.js")).href);

test.after(() => {
  fs.rmSync(TMP_OUT, { recursive: true, force: true });
});

test("evaluateSubscriptionAccess handles active, grace-period, and suspended transitions", () => {
  const base = Date.parse("2027-01-10T00:00:00Z");

  const active = entitlements.evaluateSubscriptionAccess(
    { tier: "growth", status: "active", expiresAtIso: "2027-01-12T00:00:00Z", graceDays: 3 },
    base
  );
  assert.equal(active.mode, "full");
  assert.equal(active.daysRemaining, 2);
  assert.equal(active.canEditMenu, true);
  assert.match(active.bannerMessage, /expires in 2 day/);

  const grace = entitlements.evaluateSubscriptionAccess(
    { tier: "growth", status: "active", expiresAtIso: "2027-01-08T00:00:00Z", graceDays: 3 },
    base
  );
  assert.equal(grace.mode, "read_only_grace");
  assert.equal(grace.canCreateOrder, true);
  assert.equal(grace.canEditMenu, false);
  assert.equal(grace.graceDaysRemaining, 1);

  const suspended = entitlements.evaluateSubscriptionAccess(
    { tier: "growth", status: "active", expiresAtIso: "2027-01-01T00:00:00Z", graceDays: 3 },
    base
  );
  assert.equal(suspended.mode, "suspended");
  assert.equal(suspended.canCreateOrder, false);
});

test("checkQuotaAllowance enforces tier limits accurately", () => {
  const ok = entitlements.checkQuotaAllowance("starter", "tables", 19, 1);
  assert.equal(ok.allowed, true);
  assert.equal(ok.remaining, 1);

  const over = entitlements.checkQuotaAllowance("starter", "tables", 20, 1);
  assert.equal(over.allowed, false);
  assert.match(over.reason, /starter plan allows up to 20 tables/);
});

test("validateBdMobileWalletTx normalizes BD numbers and checks bKash/Nagad/Rocket TrxIDs", () => {
  const validBkash = recon.validateBdMobileWalletTx({
    provider: "bkash",
    senderPhone: "+8801712-345678",
    trxId: "ab12cd34ef",
    amountPaisa: 45000,
  });
  assert.equal(validBkash.valid, true);
  assert.equal(validBkash.normalizedPhone, "01712345678");
  assert.equal(validBkash.normalizedTrxId, "AB12CD34EF");

  const invalid = recon.validateBdMobileWalletTx({
    provider: "bkash",
    senderPhone: "01112345678", // 011 invalid BD prefix
    trxId: "SHORT",
    amountPaisa: -100,
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.length, 3);
});

test("reconcileShiftLedger computes exact paisa totals and flags unpaid orders and duplicate TrxIDs", () => {
  const report = recon.reconcileShiftLedger(
    [
      { orderId: "ORD-1", totalPaisa: 50000, status: "completed" },
      { orderId: "ORD-2", totalPaisa: 35000, status: "served" },
      { orderId: "ORD-3", totalPaisa: 20000, status: "canceled" },
    ],
    [
      { orderId: "ORD-1", method: "bkash", amountPaisa: 50000, trxId: "TX99887766" },
      { orderId: "ORD-2", method: "bkash", amountPaisa: 30000, trxId: "tx99887766" }, // duplicate TrxID & short 5000 paisa
    ]
  );

  assert.equal(report.expectedPaisa, 85000);
  assert.equal(report.collectedPaisa, 80000);
  assert.equal(report.variancePaisa, -5000);
  assert.equal(report.balanced, false);
  assert.deepEqual(report.unpaidOrderIds, ["ORD-2"]);
  assert.deepEqual(report.duplicateTrxIds, ["TX99887766"]);
  assert.equal(report.byMethodPaisa.bkash, 80000);
});

test("reconcileShiftLedger marks clean balanced shift as balanced=true", () => {
  const report = recon.reconcileShiftLedger(
    [{ orderId: "ORD-10", totalPaisa: 120000, status: "completed" }],
    [
      { orderId: "ORD-10", method: "cash", amountPaisa: 70000 },
      { orderId: "ORD-10", method: "nagad", amountPaisa: 50000, trxId: "NGD123456" },
    ]
  );
  assert.equal(report.balanced, true);
  assert.equal(report.variancePaisa, 0);
  assert.deepEqual(report.unpaidOrderIds, []);
  assert.deepEqual(report.duplicateTrxIds, []);
});
