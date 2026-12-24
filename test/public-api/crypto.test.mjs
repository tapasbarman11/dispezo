import assert from "node:assert/strict";
import test from "node:test";

delete process.env.ENCRYPTION_KEY;
const { decrypt, encrypt } = await import("../../src/lib/crypto.ts");

test("encryption helpers load without a build-time key", () => {
  assert.throws(() => encrypt("token"), /ENCRYPTION_KEY must be configured/);
});

test("credentials round-trip using the runtime encryption key", () => {
  process.env.ENCRYPTION_KEY = "test-only-encryption-key";

  const ciphertext = encrypt("meta-access-token");

  assert.equal(decrypt(ciphertext), "meta-access-token");
  assert.notEqual(ciphertext, "meta-access-token");
});
