import pool from "@/lib/db";
import { canTransitionMessageStatus, normalizeMetaStatus } from "@/lib/public-api/security";
import { enqueueMessageStatusEvent } from "@/lib/public-api/webhooks";

type MetaError = {
  code?: string | number;
  title?: string;
  error_data?: { details?: string };
};

type MetaStatus = {
  id: string;
  status: string;
  errors?: MetaError[];
};

type IncomingMessage = {
  id: string;
  from: string;
  [key: string]: unknown;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMetaStatus(value: unknown): value is MetaStatus {
  return isRecord(value) && typeof value.id === "string" && typeof value.status === "string";
}

function isIncomingMessage(value: unknown): value is IncomingMessage {
  return isRecord(value) && typeof value.id === "string" && typeof value.from === "string";
}

export async function processWebhook(payload: unknown): Promise<void> {
  if (!isRecord(payload) || !Array.isArray(payload.entry)) return;

  for (const entry of payload.entry) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) continue;
    for (const change of entry.changes) {
      if (!isRecord(change) || !isRecord(change.value)) continue;
      const value = change.value;

      if (Array.isArray(value.statuses)) {
        for (const status of value.statuses) {
          if (isMetaStatus(status)) await updateMessageStatus(status);
        }
      }

      if (Array.isArray(value.messages)) {
        for (const message of value.messages) {
          if (isIncomingMessage(message)) await saveIncomingMessage(message);
        }
      }
    }
  }
}

async function updateMessageStatus(status: MetaStatus): Promise<void> {
  const normalized =
    status.status === "failed" ? "Failed"
      : status.status === "delivered" ? "Delivered"
        : status.status === "read" ? "Read"
          : status.status === "sent" ? "Sent"
            : status.status;

  const apiStatus = normalizeMetaStatus(status.status);
  if (apiStatus) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `SELECT id, status FROM public_api_messages WHERE whatsapp_message_id = $1 LIMIT 1 FOR UPDATE`,
        [status.id],
      );
      const row = current.rows[0];
      if (row && canTransitionMessageStatus(row.status, apiStatus)) {
        const metaError = status.errors?.[0];
        const updated = await client.query(
          `
            UPDATE public_api_messages
            SET status = $2,
                sent_at = CASE WHEN $2 = 'sent' THEN COALESCE(sent_at, NOW()) ELSE sent_at END,
                delivered_at = CASE WHEN $2 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
                read_at = CASE WHEN $2 = 'read' THEN COALESCE(read_at, NOW()) ELSE read_at END,
                error_code = CASE WHEN $2 = 'failed' THEN $3 ELSE error_code END,
                error_message = CASE WHEN $2 = 'failed' THEN $4 ELSE error_message END,
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
          `,
          [
            row.id,
            apiStatus,
            metaError?.code ? String(metaError.code).slice(0, 80) : "meta_delivery_failed",
            String(metaError?.error_data?.details ?? metaError?.title ?? "WhatsApp delivery failed.").slice(0, 500),
          ],
        );
        if (updated.rows[0]) await enqueueMessageStatusEvent(client, updated.rows[0]);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  await pool.query(
    `
      UPDATE messages
      SET status = $1,
          delivered_at = CASE WHEN $2 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
          read_at = CASE WHEN $2 = 'read' THEN COALESCE(read_at, NOW()) ELSE read_at END
      WHERE whatsapp_message_id = $3
    `,
    [normalized, status.status, status.id],
  );
}

async function saveIncomingMessage(message: IncomingMessage): Promise<void> {
  await pool.query(
    `
      INSERT INTO messages
        (phone, whatsapp_message_id, status, direction, payload, sent_at)
      VALUES ($1, $2, 'received', 'inbound', $3, NOW())
    `,
    [message.from, message.id, JSON.stringify(message)],
  );
}
