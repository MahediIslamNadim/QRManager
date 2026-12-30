import test from "node:test";
import assert from "node:assert/strict";

import {
  buildCallMeBotUrl,
  normalizeBdPhone,
  sanitizeEmailSubject,
  timingSafeEqualStr,
  verifyWebhookAuth,
} from "../supabase/functions/_shared/webhookSecurity.mjs";

test("timingSafeEqualStr matches identical non-empty strings only", () => {
  assert.equal(timingSafeEqualStr("secret-token", "secret-token"), true);
  assert.equal(timingSafeEqualStr("secret-token", "secret-tokeN"), false);
  assert.equal(timingSafeEqualStr("short", "longer-secret"), false);
  assert.equal(timingSafeEqualStr("", ""), false);
  assert.equal(timingSafeEqualStr(null, "secret"), false);
});

test("verifyWebhookAuth validates x-webhook-secret and Bearer tokens safely", () => {
  const h1 = new Headers({ "x-webhook-secret": "whsec_123" });
  const h2 = new Headers({ Authorization: "Bearer srv_key_456" });
  const h3 = new Headers({ Authorization: "Bearer wrong_token" });

  assert.equal(
    verifyWebhookAuth(h1, { sharedSecret: "whsec_123", serviceRoleKey: "srv_key_456" }),
    true
  );
  assert.equal(
    verifyWebhookAuth(h2, { sharedSecret: "whsec_123", serviceRoleKey: "srv_key_456" }),
    true
  );
  assert.equal(
    verifyWebhookAuth(h3, { sharedSecret: "whsec_123", serviceRoleKey: "srv_key_456" }),
    false
  );
});

test("normalizeBdPhone normalizes 01x, 1x, +8801x, and 008801x formats and rejects invalid numbers", () => {
  assert.equal(normalizeBdPhone("01712-345678"), "8801712345678");
  assert.equal(normalizeBdPhone("1712345678"), "8801712345678");
  assert.equal(normalizeBdPhone("+880 1812 345678"), "8801812345678");
  assert.equal(normalizeBdPhone("008801912345678"), "8801912345678");

  assert.equal(normalizeBdPhone(""), null);
  assert.equal(normalizeBdPhone("abc"), null);
  assert.equal(normalizeBdPhone("01234567890"), null); // invalid operator prefix 012
  assert.equal(normalizeBdPhone("0171234"), null); // too short
});

test("sanitizeEmailSubject strips CR/LF header injection attempts and bounds length", () => {
  assert.equal(
    sanitizeEmailSubject("New Order\r\nBcc: attacker@evil.test\nTotal: 500"),
    "New Order Bcc: attacker@evil.test Total: 500"
  );
  assert.equal(sanitizeEmailSubject("a".repeat(250), 50).length, 50);
});

test("buildCallMeBotUrl encodes special characters in message and apikey safely", () => {
  const built = buildCallMeBotUrl("8801712345678", "Order #1 & ৳500", "key&evil=1");
  const parsed = new URL(built);
  assert.equal(parsed.origin, "https://api.callmebot.com");
  assert.equal(parsed.searchParams.get("phone"), "+8801712345678");
  assert.equal(parsed.searchParams.get("text"), "Order #1 & ৳500");
  assert.equal(parsed.searchParams.get("apikey"), "key&evil=1");
});
