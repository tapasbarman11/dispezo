import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { getOwnedOrganization } from "@/lib/public-api/dashboard";

export const runtime = "nodejs";

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await getOwnedOrganization(request);
  if ("response" in owner) return owner.response;
  const { id } = await context.params;

  const result = await pool.query(
    `DELETE FROM public_api_webhooks WHERE id = $1 AND organization_id = $2 RETURNING id`,
    [id, owner.organizationId],
  );
  if (!result.rows.length) return NextResponse.json({ error: "Webhook not found." }, { status: 404 });
  return NextResponse.json({ success: true });
}
