import { NextResponse } from "next/server";
import { apiError } from "@/lib/public-api/auth";
import { constantTimeEqual } from "@/lib/public-api/security";
import { dispatchPendingWebhookDeliveries } from "@/lib/public-api/webhook-delivery";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return apiError("service_not_configured", "Webhook dispatch is not configured.", 503);

  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.match(/^Bearer (.+)$/)?.[1] ?? "";
  if (!token || !constantTimeEqual(token, secret)) {
    return apiError("unauthorized", "A valid dispatch credential is required.", 401);
  }

  const result = await dispatchPendingWebhookDeliveries();
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}
