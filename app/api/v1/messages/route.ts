import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { decrypt } from "@/lib/crypto";
import pool from "@/lib/db";
import { getConnectionByOrganization } from "@/lib/api/whatsapp/service";
import { metaPOST, MetaApiError } from "@/lib/meta/client";
import { authenticateApiKey, apiError, readJsonBody } from "@/lib/public-api/auth";
import { enqueueMessageStatusEvent } from "@/lib/public-api/webhooks";

export const runtime = "nodejs";

const recipientSchema = z.string().regex(/^\+?[1-9]\d{6,14}$/).transform((value) => value.replace(/^\+/, ""));
const componentSchema = z.record(z.string(), z.unknown());
const messageSchema = z.discriminatedUnion("type", [
  z.object({
    to: recipientSchema,
    type: z.literal("template"),
    template: z.object({
      name: z.string().trim().min(1).max(512),
      language: z.string().trim().min(2).max(32).default("en_US"),
      components: z.array(componentSchema).max(10).optional(),
    }).strict(),
  }).strict(),
  z.object({
    to: recipientSchema,
    type: z.literal("text"),
    text: z.string().trim().min(1).max(4096),
    preview_url: z.boolean().optional().default(false),
  }).strict(),
]);

type ParsedMessage = z.infer<typeof messageSchema>;
type StoredMessageRow = { id: string; organization_id: string; created_at: Date | string };

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

async function finishFailedMessage(
  messageId: string,
  organizationId: string,
  errorCode: string,
  errorMessage: string,
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `
        UPDATE public_api_messages
        SET status = 'failed', error_code = $3, error_message = $4, updated_at = NOW()
        WHERE id = $1 AND organization_id = $2 AND status IN ('processing', 'accepted')
        RETURNING *
      `,
      [messageId, organizationId, errorCode, errorMessage],
    );
    if (result.rows[0]) await enqueueMessageStatusEvent(client, result.rows[0]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function returnExistingIdempotentMessage(
  keyId: string,
  idempotencyKey: string,
  requestHash: string,
): Promise<Response | null> {
  const existing = await pool.query(
    `SELECT id, request_hash, status, whatsapp_message_id FROM public_api_messages WHERE api_key_id = $1 AND idempotency_key = $2`,
    [keyId, idempotencyKey],
  );
  const message = existing.rows[0];
  if (!message) return null;
  if (message.request_hash !== requestHash) {
    return apiError("idempotency_conflict", "This Idempotency-Key was already used with a different request body.", 409);
  }
  return NextResponse.json({
    id: message.id,
    status: message.status,
    whatsappMessageId: message.whatsapp_message_id,
    duplicate: true,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const auth = await authenticateApiKey(request, "messages:send");
  if ("response" in auth) return auth.response;

  let parsed: ParsedMessage;
  try {
    parsed = messageSchema.parse(await readJsonBody(request));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Request body is invalid.";
    return apiError("invalid_request", message, 400);
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim() || null;
  if (idempotencyKey && !/^[A-Za-z0-9._:-]{1,128}$/.test(idempotencyKey)) {
    return apiError("invalid_request", "Idempotency-Key must contain 1 to 128 safe characters.", 400);
  }
  const requestHash = createHash("sha256").update(JSON.stringify(parsed)).digest("hex");
  if (idempotencyKey) {
    const duplicate = await returnExistingIdempotentMessage(auth.key.id, idempotencyKey, requestHash);
    if (duplicate) return duplicate;
  }

  let messageRow: StoredMessageRow;
  try {
    const inserted = await pool.query(
      `
        INSERT INTO public_api_messages
          (organization_id, api_key_id, idempotency_key, request_hash, to_phone, message_type, template_name, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'processing')
        RETURNING id, organization_id, created_at
      `,
      [
        auth.key.organizationId,
        auth.key.id,
        idempotencyKey,
        requestHash,
        parsed.to,
        parsed.type,
        parsed.type === "template" ? parsed.template.name : null,
      ],
    );
    messageRow = inserted.rows[0];
  } catch (error) {
    if (idempotencyKey && isUniqueViolation(error)) {
      const duplicate = await returnExistingIdempotentMessage(auth.key.id, idempotencyKey, requestHash);
      if (duplicate) return duplicate;
    }
    throw error;
  }

  try {
    const account = await getConnectionByOrganization(auth.key.organizationId);
    if (!account) {
      await finishFailedMessage(messageRow.id, auth.key.organizationId, "whatsapp_not_connected", "No WhatsApp account is connected to this organization.");
      return NextResponse.json({
        id: messageRow.id,
        status: "failed",
        error: { code: "whatsapp_not_connected", message: "No WhatsApp account is connected to this organization." },
      }, { status: 409, headers: { "Cache-Control": "no-store" } });
    }

    const accessToken = decrypt(account.access_token);
    const payload = parsed.type === "template"
      ? {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: parsed.to,
          type: "template",
          template: {
            name: parsed.template.name,
            language: { code: parsed.template.language },
            ...(parsed.template.components?.length ? { components: parsed.template.components } : {}),
          },
        }
      : {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: parsed.to,
          type: "text",
          text: { body: parsed.text, preview_url: parsed.preview_url },
        };

    const metaResponse = await metaPOST<{ messages?: Array<{ id: string }> }>(
      `/${account.phone_number_id}/messages`,
      accessToken,
      payload,
    );
    const whatsappMessageId = metaResponse.messages?.[0]?.id;
    if (!whatsappMessageId) throw new Error("Meta did not return a message identifier.");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `
          UPDATE public_api_messages
          SET whatsapp_message_id = $2, status = 'accepted', updated_at = NOW()
          WHERE id = $1 AND organization_id = $3
          RETURNING *
        `,
        [messageRow.id, whatsappMessageId, auth.key.organizationId],
      );
      const publicMessage = updated.rows[0];
      if (!publicMessage) throw new Error("Message tracking row was not found.");
      await enqueueMessageStatusEvent(client, publicMessage);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    // Keep the existing Dispezo activity feed populated without making the
    // public API's own status record depend on this legacy reporting table.
    try {
      await pool.query(
        `
          INSERT INTO messages
            (organization_id, campaign_id, phone, template_name, whatsapp_message_id, status, sent_at)
          VALUES ($1, NULL, $2, $3, $4, 'Sent', NOW())
        `,
        [auth.key.organizationId, parsed.to, parsed.type === "template" ? parsed.template.name : null, whatsappMessageId],
      );
    } catch {
      // The public API's own tracking table is authoritative for this endpoint.
    }

    return NextResponse.json({
      id: messageRow.id,
      status: "accepted",
      whatsappMessageId,
      to: parsed.to,
    }, {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
        Location: `/api/v1/messages/${messageRow.id}`,
      },
    });
  } catch (error) {
    const errorCode = error instanceof MetaApiError ? "meta_request_failed" : "message_send_failed";
    await finishFailedMessage(messageRow.id, auth.key.organizationId, errorCode, "WhatsApp did not accept this message.");
    return NextResponse.json({
      id: messageRow.id,
      status: "failed",
      error: { code: errorCode, message: "WhatsApp did not accept this message. Check the message status and try again if appropriate." },
    }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
