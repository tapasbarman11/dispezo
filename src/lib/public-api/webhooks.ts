import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

type PublicMessage = {
  id: string;
  organization_id: string;
  whatsapp_message_id: string | null;
  to_phone: string;
  message_type: string;
  template_name: string | null;
  status: string;
  error_code?: string | null;
  error_message?: string | null;
  created_at: Date | string;
  sent_at?: Date | string | null;
  delivered_at?: Date | string | null;
  read_at?: Date | string | null;
};

export async function enqueueMessageStatusEvent(
  client: PoolClient,
  message: PublicMessage,
): Promise<void> {
  const eventId = randomUUID();
  const payload = {
    id: eventId,
    event: "message.status",
    created_at: new Date().toISOString(),
    data: {
      id: message.id,
      whatsapp_message_id: message.whatsapp_message_id,
      to: message.to_phone,
      type: message.message_type,
      template: message.template_name,
      status: message.status,
      error: message.error_code
        ? { code: message.error_code, message: message.error_message ?? "Message delivery failed." }
        : null,
      created_at: message.created_at,
      sent_at: message.sent_at ?? null,
      delivered_at: message.delivered_at ?? null,
      read_at: message.read_at ?? null,
    },
  };

  await client.query(
    `
      INSERT INTO public_api_webhook_deliveries (webhook_id, event_id, event_type, payload)
      SELECT id, $2, 'message.status', $3::jsonb
      FROM public_api_webhooks
      WHERE organization_id = $1
        AND active = TRUE
        AND events @> ARRAY['message.status']::TEXT[]
    `,
    [message.organization_id, eventId, JSON.stringify(payload)],
  );
}
