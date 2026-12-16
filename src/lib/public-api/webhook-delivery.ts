import { resolve4 } from "node:dns/promises";
import { isIP } from "node:net";
import https from "node:https";
import pool from "@/lib/db";
import { decryptWebhookSecret } from "./secrets";
import { signWebhook } from "./security";

type WebhookTarget = { url: URL; address: string };
type DeliveryRow = {
  id: string;
  webhook_id: string;
  event_type: string;
  payload: unknown;
  attempt_count: number;
};

function isPublicIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b, c] = octets;
  return !(
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 192 && b === 0 && c === 2) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

export async function validateWebhookTarget(input: string): Promise<WebhookTarget> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("Webhook URL is invalid.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (url.port && url.port !== "443") ||
    isIP(url.hostname) !== 0 ||
    !url.hostname.includes(".")
  ) {
    throw new Error("Webhook URLs must use HTTPS on port 443 with a public hostname.");
  }

  const addresses = await resolve4(url.hostname);
  if (!addresses.length || addresses.some((address) => !isPublicIpv4(address))) {
    throw new Error("Webhook hostname must resolve only to public IPv4 addresses.");
  }
  return { url, address: addresses[0] };
}

function postPinned(target: WebhookTarget, body: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const agent = new https.Agent({
      keepAlive: false,
      lookup: ((hostname: string, options: { all?: boolean } | ((error: NodeJS.ErrnoException | null, address: string, family: number) => void), callback?: (error: NodeJS.ErrnoException | null, address: string, family: number) => void) => {
        const done = typeof options === "function" ? options : callback;
        if (!done) return;
        if (typeof options !== "function" && options.all) {
          (done as unknown as (error: NodeJS.ErrnoException | null, addresses: { address: string; family: number }[]) => void)(null, [
            { address: target.address, family: 4 },
          ]);
          return;
        }
        done(null, target.address, 4);
      }) as never,
    });
    const request = https.request(target.url, {
      method: "POST",
      agent,
      headers,
      servername: target.url.hostname,
    }, (response) => {
      response.resume();
      response.once("end", () => {
        agent.destroy();
        resolve(response.statusCode ?? 0);
      });
      response.once("error", (error) => {
        agent.destroy();
        reject(error);
      });
    });
    const timeout = setTimeout(() => request.destroy(new Error("Webhook request timed out.")), 5000);
    request.once("error", (error) => {
      clearTimeout(timeout);
      agent.destroy();
      reject(error);
    });
    request.once("close", () => clearTimeout(timeout));
    request.end(body);
  });
}

async function deliver(row: DeliveryRow): Promise<void> {
  const endpoint = await pool.query(
    `SELECT url, secret_ciphertext FROM public_api_webhooks WHERE id = $1 AND active = TRUE`,
    [row.webhook_id],
  );
  if (!endpoint.rows.length) {
    await pool.query(
      `
        UPDATE public_api_webhook_deliveries
        SET status = 'failed', last_error = 'Webhook endpoint was removed or deactivated.', locked_at = NULL
        WHERE id = $1
      `,
      [row.id],
    );
    return;
  }

  const target = await validateWebhookTarget(endpoint.rows[0].url);
  const secret = decryptWebhookSecret(endpoint.rows[0].secret_ciphertext);
  const body = JSON.stringify(row.payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = signWebhook(secret, timestamp, body);
  const status = await postPinned(target, body, {
    "Content-Type": "application/json",
    "Content-Length": String(Buffer.byteLength(body)),
    "User-Agent": "Dispezo-Webhooks/1.0",
    "X-Dispezo-Event": row.event_type,
    "X-Dispezo-Delivery": row.id,
    "X-Dispezo-Timestamp": timestamp,
    "X-Dispezo-Signature": signature,
  });
  if (status < 200 || status >= 300) throw new Error(`Webhook endpoint returned HTTP ${status}.`);

  await pool.query(
    `
      UPDATE public_api_webhook_deliveries
      SET status = 'delivered', attempt_count = attempt_count + 1,
          last_response_status = $2, last_error = NULL,
          locked_at = NULL, delivered_at = NOW()
      WHERE id = $1
    `,
    [row.id, status],
  );
}

async function recordFailure(row: DeliveryRow, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : "Webhook delivery failed.";
  const attempt = Number(row.attempt_count) + 1;
  const retryDelayMs = Math.min(6 * 60 * 60 * 1000, 15_000 * 2 ** Math.min(attempt - 1, 10));
  await pool.query(
    `
      UPDATE public_api_webhook_deliveries
      SET status = CASE WHEN $2 >= 8 THEN 'failed' ELSE 'pending' END,
          attempt_count = $2,
          next_attempt_at = NOW() + ($3 * INTERVAL '1 millisecond'),
          last_error = LEFT($4, 500), locked_at = NULL
      WHERE id = $1
    `,
    [row.id, attempt, retryDelayMs, message],
  );
}

export async function dispatchPendingWebhookDeliveries(): Promise<{ claimed: number; delivered: number; failed: number }> {
  const client = await pool.connect();
  let rows: DeliveryRow[] = [];
  try {
    await client.query("BEGIN");
    const claimed = await client.query(
      `
        WITH due AS (
          SELECT id
          FROM public_api_webhook_deliveries
          WHERE (status = 'pending' AND next_attempt_at <= NOW())
             OR (status = 'sending' AND locked_at < NOW() - INTERVAL '2 minutes')
          ORDER BY next_attempt_at, created_at
          LIMIT 10
          FOR UPDATE SKIP LOCKED
        )
        UPDATE public_api_webhook_deliveries d
        SET status = 'sending', locked_at = NOW()
        FROM due
        WHERE d.id = due.id
        RETURNING d.*
      `,
    );
    rows = claimed.rows as DeliveryRow[];
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  let delivered = 0;
  let failed = 0;
  await Promise.all(rows.map(async (row) => {
    try {
      await deliver(row);
      delivered += 1;
    } catch (error) {
      await recordFailure(row, error);
      failed += 1;
    }
  }));
  return { claimed: rows.length, delivered, failed };
}
