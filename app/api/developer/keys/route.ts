import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/db";
import { createApiKey } from "@/lib/public-api/security";
import { getOwnedOrganization } from "@/lib/public-api/dashboard";

export const runtime = "nodejs";

const createKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
}).strict();

export async function GET(request: Request) {
  const owner = await getOwnedOrganization(request);
  if ("response" in owner) return owner.response;

  const result = await pool.query(
    `
      SELECT id, name, key_prefix, scopes, rate_limit_per_minute, last_used_at, revoked_at, created_at
      FROM public_api_keys
      WHERE organization_id = $1
      ORDER BY created_at DESC
    `,
    [owner.organizationId],
  );
  return NextResponse.json({ keys: result.rows }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const owner = await getOwnedOrganization(request);
  if ("response" in owner) return owner.response;

  let parsed: z.infer<typeof createKeySchema>;
  try {
    parsed = createKeySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: "Enter a key name between 1 and 80 characters." }, { status: 400 });
  }

  const key = createApiKey();
  const result = await pool.query(
    `
      INSERT INTO public_api_keys
        (organization_id, created_by_user_id, name, key_prefix, key_hash, scopes)
      VALUES ($1, $2, $3, $4, $5, ARRAY['messages:send', 'messages:read']::TEXT[])
      RETURNING id, name, key_prefix, scopes, rate_limit_per_minute, created_at
    `,
    [owner.organizationId, owner.userId, parsed.name, key.prefix, key.hash],
  );

  return NextResponse.json(
    { key: { ...result.rows[0], secret: key.token } },
    { status: 201, headers: { "Cache-Control": "no-store" } },
  );
}
