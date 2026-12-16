import { NextRequest, NextResponse } from "next/server";

import { processWebhook } from "@/lib/meta/webhook";
import { verifyMetaWebhookSignature } from "@/lib/public-api/security";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode");
  const token = req.nextUrl.searchParams.get("hub.verify_token");
  const challenge = req.nextUrl.searchParams.get("hub.challenge");

  if (
    mode === "subscribe" &&
    token === process.env.META_VERIFY_TOKEN
  ) {
    return new NextResponse(challenge, {
      status: 200,
    });
  }

  return new NextResponse("Forbidden", {
    status: 403,
  });
}

export async function POST(req: NextRequest) {
  try {
    const appSecret = process.env.META_APP_SECRET;
    if (!appSecret) {
      return NextResponse.json({ success: false, message: "Meta webhook signature verification is not configured." }, { status: 503 });
    }

    const rawBody = Buffer.from(await req.arrayBuffer());
    const signature = req.headers.get("x-hub-signature-256") ?? "";
    if (!verifyMetaWebhookSignature(appSecret, rawBody, signature)) {
      return NextResponse.json({ success: false, message: "Invalid Meta webhook signature." }, { status: 401 });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody.toString("utf8")) as unknown;
    } catch {
      return NextResponse.json({ success: false, message: "Invalid webhook JSON." }, { status: 400 });
    }

    await processWebhook(payload);

    return NextResponse.json({
      success: true,
    });
  } catch {
    return NextResponse.json(
      {
        success: false,
        message: "Unable to process Meta webhook.",
      },
      {
        status: 500,
      }
    );
  }
}
