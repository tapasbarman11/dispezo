import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/db";
import { authenticateApiKey, apiError } from "@/lib/public-api/auth";

export const runtime = "nodejs";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const auth = await authenticateApiKey(request, "messages:read");
  if ("response" in auth) return auth.response;
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) return apiError("not_found", "Message not found.", 404);

  const result = await pool.query(
    `
      SELECT id, to_phone, message_type, template_name, whatsapp_message_id,
             status, error_code, error_message, created_at, sent_at, delivered_at, read_at
      FROM public_api_messages
      WHERE id = $1 AND organization_id = $2
      LIMIT 1
    `,
    [id, auth.key.organizationId],
  );
  const message = result.rows[0];
  if (!message) return apiError("not_found", "Message not found.", 404);

  return NextResponse.json({
    id: message.id,
    to: message.to_phone,
    type: message.message_type,
    template: message.template_name,
    whatsappMessageId: message.whatsapp_message_id,
    status: message.status,
    error: message.error_code ? { code: message.error_code, message: message.error_message } : null,
    createdAt: message.created_at,
    sentAt: message.sent_at,
    deliveredAt: message.delivered_at,
    readAt: message.read_at,
  }, { headers: { "Cache-Control": "no-store" } });
}
