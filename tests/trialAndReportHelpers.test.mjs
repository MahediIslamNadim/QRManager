import test from "node:test";
import assert from "node:assert/strict";

import {
  buildSafeCallMeBotUrl,
  evaluateTrialEligibility,
  isValidUuid,
  normalizeBdMobile,
  summarizeDailyOrders,
  timingSafeEqualStr,
  verifyCronWebhookAuth,
} from "../supabase/functions/_shared/trialAndReportHelpers.mjs";

test("isValidUuid accepts RFC 4122 UUIDs and rejects malformed strings", () => {
  assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidUuid("not-a-uuid"), false);
  assert.equal(isValidUuid(""), false);
  assert.equal(isValidUuid(null), false);
});

test("timingSafeEqualStr and verifyCronWebhookAuth validate secrets safely", () => {
  assert.equal(timingSafeEqualStr("secret-1", "secret-1"), true);
  assert.equal(timingSafeEqualStr("secret-1", "secret-2"), false);
  assert.equal(timingSafeEqualStr("", ""), false);

  const hSecret = new Headers({ "x-webhook-secret": "cron_tok_99" });
  const hBearer = new Headers({ Authorization: "Bearer srv_tok_88" });
  const hBad = new Headers({ Authorization: "Bearer wrong_tok" });

  assert.equal(
    verifyCronWebhookAuth(hSecret, { sharedSecret: "cron_tok_99", serviceRoleKey: "srv_tok_88" }),
    true,
  );
  assert.equal(
    verifyCronWebhookAuth(hBearer, { sharedSecret: "cron_tok_99", serviceRoleKey: "srv_tok_88" }),
    true,
  );
  assert.equal(
    verifyCronWebhookAuth(hBad, { sharedSecret: "cron_tok_99", serviceRoleKey: "srv_tok_88" }),
    false,
  );
});

test("evaluateTrialEligibility blocks active paid, already-reactivated, and malformed trial records", () => {
  const initialCreated = "2026-01-01T00:00:00Z";
  const initialExpiry = "2026-01-15T00:00:00Z"; // 14 days later
  const reactivatedExpiry = "2026-02-01T00:00:00Z"; // > 16 days later

  assert.equal(
    evaluateTrialEligibility({
      status: "inactive",
      subscription_status: "expired",
      created_at: initialCreated,
      trial_ends_at: initialExpiry,
    }).eligible,
    true,
  );

  // Active paid restaurant should never be eligible even if subscription_status lags
  assert.equal(
    evaluateTrialEligibility({
      status: "active_paid",
      subscription_status: "expired",
      created_at: initialCreated,
      trial_ends_at: initialExpiry,
    }).eligible,
    false,
  );

  // Already reactivated once
  assert.equal(
    evaluateTrialEligibility({
      status: "inactive",
      subscription_status: "expired",
      created_at: initialCreated,
      trial_ends_at: reactivatedExpiry,
    }).eligible,
    false,
  );

  // Malformed date must fail closed instead of bypassing NaN comparison
  assert.equal(
    evaluateTrialEligibility({
      status: "inactive",
      subscription_status: "expired",
      created_at: initialCreated,
      trial_ends_at: "not-a-date",
    }).eligible,
    false,
  );
});

test("normalizeBdMobile normalizes valid BD numbers and rejects invalid prefixes/lengths", () => {
  assert.equal(normalizeBdMobile("01712-345678"), "8801712345678");
  assert.equal(normalizeBdMobile("1712345678"), "8801712345678");
  assert.equal(normalizeBdMobile("+880 1812 345 678"), "8801812345678");
  assert.equal(normalizeBdMobile("008801912345678"), "8801912345678");
  assert.equal(normalizeBdMobile("01212345678"), null);
  assert.equal(normalizeBdMobile("12345"), null);
});

test("summarizeDailyOrders excludes cancelled/rejected orders and handles non-finite totals", () => {
  const summary = summarizeDailyOrders([
    { id: "o1", total: 500, status: "completed" },
    { id: "o2", total: 300, status: "served" },
    { id: "o3", total: 999, status: "cancelled" },
    { id: "o4", total: 450, status: "rejected" },
    { id: "o5", total: "not-a-number", status: "completed" },
  ]);

  assert.equal(summary.totalOrders, 3);
  assert.equal(summary.cancelledOrders, 2);
  assert.equal(summary.totalRevenue, 800);
  assert.equal(summary.avgOrder, 267);
  assert.deepEqual(summary.validOrderIds, ["o1", "o2", "o5"]);
});

test("buildSafeCallMeBotUrl properly encodes message and apikey parameters", () => {
  const built = buildSafeCallMeBotUrl("8801712345678", "দৈনিক আয়: ৳800 & ২টি অর্ডার", "key&inject=1");
  const parsed = new URL(built);
  assert.equal(parsed.origin, "https://api.callmebot.com");
  assert.equal(parsed.searchParams.get("phone"), "+8801712345678");
  assert.equal(parsed.searchParams.get("text"), "দৈনিক আয়: ৳800 & ২টি অর্ডার");
  assert.equal(parsed.searchParams.get("apikey"), "key&inject=1");
});
