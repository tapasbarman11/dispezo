import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/db";
import { getOwnedOrganization } from "@/lib/public-api/dashboard";
import { encryptWebhookSecret } from "@/lib/public-api/secrets";
import { validateWebhookTarget } from "@/lib/public-api/webhook-delivery";

export const runtime = "nodejs";

const createWebhookSchema = z.object({
  url: z.string().trim().url().max(2048),
}).strict();

export async function GET(request: Request) {
  const owner = await getOwnedOrganization(request);
  if ("response" in owner) return owner.response;

  const result = await pool.query(
    `
      SELECT id, url, events, secret_prefix, active, created_at, updated_at
      FROM public_api_webhooks
      WHERE organization_id = $1
      ORDER BY created_at DESC
    `,
    [owner.organizationId],
  );
  return NextResponse.json({ webhooks: result.rows }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const owner = await getOwnedOrganization(request);
  if ("response" in owner) return owner.response;

  let parsed: z.infer<typeof createWebhookSchema>;
  try {
    parsed = createWebhookSchema.parse(await request.json());
    await validateWebhookTarget(parsed.url);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook URL is invalid.";
    return NextResponse.json({ error: message }, { status: 400 });
  }

  const secret = `dzwsec_${randomBytes(32).toString("base64url")}`;
  const result = await pool.query(
    `
      INSERT INTO public_api_webhooks
        (organization_id, created_by_user_id, url, events, secret_prefix, secret_ciphertext)
      VALUES ($1, $2, $3, ARRAY['message.status']::TEXT[], $4, $5)
      RETURNING id, url, events, secret_prefix, active, created_at
    `,
    [owner.organizationId, owner.userId, parsed.url, secret.slice(0, 14), encryptWebhookSecret(secret)],
  );

  return NextResponse.json(
    { webhook: { ...result.rows[0], secret } },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
