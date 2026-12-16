import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  canTransitionMessageStatus,
  constantTimeEqual,
  createApiKey,
  hashSecret,
  signWebhook,
  verifyMetaWebhookSignature,
  verifyWebhookSignature,
} from "../../src/lib/public-api/security.ts";

test("API keys are high-entropy bearer secrets and are stored as hashes", () => {
  const first = createApiKey();
  const second = createApiKey();

  assert.match(first.token, /^dpz_live_[A-Za-z0-9_-]{43}$/);
  assert.equal(first.prefix, first.token.slice(0, 20));
  assert.equal(first.hash, hashSecret(first.token));
  assert.notEqual(first.hash, first.token);
  assert.notEqual(first.token, second.token);
});

test("webhook signatures bind the timestamp and exact body", () => {
  const secret = "dzwsec_test_secret";
  const timestamp = "1765790000";
  const body = '{"event":"message.status"}';
  const signature = signWebhook(secret, timestamp, body);

  assert.match(signature, /^sha256=[a-f0-9]{64}$/);
  assert.equal(verifyWebhookSignature(secret, timestamp, body, signature), true);
  assert.equal(verifyWebhookSignature(secret, timestamp, `${body} `, signature), false);
  assert.equal(verifyWebhookSignature(secret, "1765790001", body, signature), false);
});

test("Meta webhook signatures authenticate the exact raw bytes", () => {
  const appSecret = "meta-app-secret";
  const body = Buffer.from('{"entry":[]}');
  const signature = `sha256=${createHmac("sha256", appSecret).update(body).digest("hex")}`;

  assert.equal(verifyMetaWebhookSignature(appSecret, body, signature), true);
  assert.equal(verifyMetaWebhookSignature(appSecret, Buffer.from('{"entry":[]} '), signature), false);
});

test("constant-time comparison rejects different values and lengths", () => {
  assert.equal(constantTimeEqual("same", "same"), true);
  assert.equal(constantTimeEqual("same", "different"), false);
  assert.equal(constantTimeEqual("short", "shorter"), false);
});

test("message statuses only move forward and terminal states stay terminal", () => {
  assert.equal(canTransitionMessageStatus("processing", "accepted"), true);
  assert.equal(canTransitionMessageStatus("accepted", "delivered"), true);
  assert.equal(canTransitionMessageStatus("delivered", "read"), true);
  assert.equal(canTransitionMessageStatus("delivered", "sent"), false);
  assert.equal(canTransitionMessageStatus("read", "delivered"), false);
  assert.equal(canTransitionMessageStatus("failed", "sent"), false);
});
