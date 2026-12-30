import test from "node:test";
import assert from "node:assert/strict";

import {
  ALLOWED_STAFF_ROLES,
  buildSafePaymentRedirectUrl,
  isValidUuid,
  normalizeEmail,
  sanitizeProfileField,
  sanitizeTranId,
  validateStaffAction,
  validateStaffPassword,
} from "../supabase/functions/_shared/adminValidation.mjs";

test("isValidUuid accepts RFC 4122 UUIDs and rejects malformed strings", () => {
  assert.equal(isValidUuid("550e8400-e29b-41d4-a716-446655440000"), true);
  assert.equal(isValidUuid("not-a-uuid"), false);
  assert.equal(isValidUuid(""), false);
  assert.equal(isValidUuid(null), false);
});

test("normalizeEmail validates and normalizes email addresses", () => {
  assert.equal(normalizeEmail("  Admin@Example.COM "), "admin@example.com");
  assert.equal(normalizeEmail("invalid-email"), null);
  assert.equal(normalizeEmail("a@b"), null);
  assert.equal(normalizeEmail(""), null);
});

test("validateStaffPassword enforces 8..128 character bounds", () => {
  assert.equal(validateStaffPassword("short"), false);
  assert.equal(validateStaffPassword("Str0ngPass!"), true);
  assert.equal(validateStaffPassword("a".repeat(129)), false);
  assert.equal(validateStaffPassword(12345678), false);
});

test("validateStaffAction rejects unknown actions instead of defaulting to add", () => {
  assert.equal(validateStaffAction(undefined), "add");
  assert.equal(validateStaffAction("add"), "add");
  assert.equal(validateStaffAction("remove"), "remove");
  assert.equal(validateStaffAction("delete_all"), null);
  assert.deepEqual(ALLOWED_STAFF_ROLES, ["admin", "waiter", "kitchen"]);
});

test("sanitizeProfileField trims, caps length, and rejects non-strings", () => {
  assert.equal(sanitizeProfileField("  Nadim  ", 10), "Nadim");
  assert.equal(sanitizeProfileField("abcdefghijkl", 5), "abcde");
  assert.equal(sanitizeProfileField("   ", 10), null);
  assert.equal(sanitizeProfileField({ evil: true }, 10), null);
});

test("sanitizeTranId and buildSafePaymentRedirectUrl block invalid IDs and unsafe schemes", () => {
  assert.equal(sanitizeTranId("TXN_2026-12345"), "TXN_2026-12345");
  assert.equal(sanitizeTranId("../../evil"), null);
  assert.equal(sanitizeTranId("ab"), null);

  assert.equal(
    buildSafePaymentRedirectUrl("https://qrmanager.app/extra", "success", { tran_id: "TXN_1234" }),
    "https://qrmanager.app/payment/result?status=success&tran_id=TXN_1234",
  );
  assert.equal(
    buildSafePaymentRedirectUrl("javascript:alert(1)", "failed", { reason: "invalid_tran_id" }),
    "https://qrmanager.app/payment/result?status=failed&reason=invalid_tran_id",
  );
});
