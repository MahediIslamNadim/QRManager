import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSslValidationUrl,
  isSslValidationMatch,
  validatePlanAmount,
} from "../supabase/functions/_shared/paymentValidation.mjs";

test("validatePlanAmount accepts valid minimums and blocks NaN/undefined/underpayment", () => {
  assert.deepEqual(validatePlanAmount("medium_smart", 9590), {
    ok: true,
    amount: 9590,
  });
  assert.deepEqual(validatePlanAmount("high_smart", 20000), {
    ok: true,
    amount: 20000,
  });
  assert.equal(validatePlanAmount("medium_smart", 9589).ok, false);
  assert.equal(validatePlanAmount("high_smart", 9590).ok, false);
  assert.equal(validatePlanAmount("medium_smart", NaN).ok, false);
  assert.equal(validatePlanAmount("medium_smart", undefined).ok, false);
  assert.equal(validatePlanAmount("unknown_plan", 99999).ok, false);
});

test("isSslValidationMatch blocks tran_id replay, currency mismatch, and bad amounts", () => {
  assert.equal(
    isSslValidationMatch(
      { status: "VALID", tran_id: "SSL_1", amount: "9590.00", currency: "BDT" },
      { tran_id: "SSL_1", amount: 9590, currency: "BDT" }
    ).valid,
    true
  );

  // Replay attempt with different tran_id
  assert.equal(
    isSslValidationMatch(
      { status: "VALID", tran_id: "SSL_OTHER", amount: "9590.00", currency: "BDT" },
      { tran_id: "SSL_1", amount: 9590, currency: "BDT" }
    ).valid,
    false
  );

  // Currency mismatch
  assert.equal(
    isSslValidationMatch(
      { status: "VALID", tran_id: "SSL_1", amount: "9590.00", currency: "USD" },
      { tran_id: "SSL_1", amount: 9590, currency: "BDT" }
    ).valid,
    false
  );

  // Underpayment / NaN
  assert.equal(
    isSslValidationMatch(
      { status: "VALID", tran_id: "SSL_1", amount: "9500.00", currency: "BDT" },
      { tran_id: "SSL_1", amount: 9590, currency: "BDT" }
    ).valid,
    false
  );
  assert.equal(
    isSslValidationMatch(
      { status: "VALID", tran_id: "SSL_1", amount: "abc", currency: "BDT" },
      { tran_id: "SSL_1", amount: 9590, currency: "BDT" }
    ).valid,
    false
  );
});

test("buildSslValidationUrl properly encodes special characters in query params", () => {
  const built = buildSslValidationUrl(
    "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php",
    "val&inject=1",
    "store#1",
    "p@ss=word"
  );
  const parsed = new URL(built);
  assert.equal(parsed.searchParams.get("val_id"), "val&inject=1");
  assert.equal(parsed.searchParams.get("store_id"), "store#1");
  assert.equal(parsed.searchParams.get("store_passwd"), "p@ss=word");
  assert.equal(parsed.searchParams.get("format"), "json");
});
