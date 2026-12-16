import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const API_KEY_PREFIX = "dpz_live_";
export const API_SCOPES = ["messages:send", "messages:read"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export type PublicMessageStatus =
  | "processing"
  | "accepted"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export function createApiKey(): { token: string; hash: string; prefix: string } {
  const token = `${API_KEY_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashSecret(token), prefix: token.slice(0, 20) };
}

export function hashSecret(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function signWebhook(secret: string, timestamp: string, rawBody: string): string {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export function verifyWebhookSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
  signature: string,
): boolean {
  return constantTimeEqual(signWebhook(secret, timestamp, rawBody), signature);
}

export function verifyMetaWebhookSignature(
  appSecret: string,
  rawBody: Uint8Array,
  signature: string,
): boolean {
  if (!/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody).digest();
  const supplied = Buffer.from(signature.slice("sha256=".length), "hex");
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}

export function normalizeMetaStatus(status: string): PublicMessageStatus | null {
  switch (status.toLowerCase()) {
    case "sent":
    case "delivered":
    case "read":
    case "failed":
      return status.toLowerCase() as PublicMessageStatus;
    default:
      return null;
  }
}

export function canTransitionMessageStatus(
  current: PublicMessageStatus,
  next: PublicMessageStatus,
): boolean {
  if (current === next || current === "read" || current === "failed") return false;
  if (current === "processing") return true;
  if (current === "accepted") return ["sent", "delivered", "read", "failed"].includes(next);
  if (current === "sent") return ["delivered", "read", "failed"].includes(next);
  return current === "delivered" && next === "read";
}

