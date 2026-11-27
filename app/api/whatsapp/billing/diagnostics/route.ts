import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session-context";
import { getConnection } from "@/lib/api/whatsapp/repository";
import { decrypt } from "@/lib/crypto";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store, private" };
const allowed = new Set(["id", "currency", "primary_funding_id", "payment_account_id", "payment_method_id", "payment_type", "funding_type", "balance", "available_balance", "available_funds", "prepaid_balance", "status"]);
function safeFields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object") return {};
  return Object.fromEntries(Object.entries(value).filter(([key, val]) => allowed.has(key) && (typeof val === "number" || typeof val === "string" && /^[A-Za-z0-9_. -]{1,80}$/.test(val))));
}
export async function POST() {
  try {
    const context = await getSessionContext();
    if (!context || context.role !== "OWNER") return NextResponse.json({ success: false, message: "Organization owner access required." }, { status: 403, headers });
    const account = await getConnection(context.organizationId);
    if (!account || !/^\d+$/.test(account.waba_id)) return NextResponse.json({ success: false, message: "No valid WhatsApp connection." }, { status: 400, headers });
    const token = decrypt(account.access_token);
    const waba = account.waba_id;
    const probes = [
      ["account", "?fields=id,currency"],
      ["primaryFunding", "?fields=primary_funding_id"],
      ["paymentConfiguration", "/payment_configuration"],
      ["paymentConfigurations", "/payment_configurations"],
      ["prepaidBalanceField", "?fields=prepaid_balance"],
      ["availableFundsField", "?fields=available_funds"],
    ];
    const results = await Promise.all(probes.map(async ([name, suffix]) => {
      try {
        const response = await fetch("https://graph.facebook.com/v23.0/" + waba + suffix, {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        const data = await response.json();
        if (!response.ok || data?.error) return { name, ok: false, httpStatus: response.status, errorCode: Number(data?.error?.code) || null, errorSubcode: Number(data?.error?.error_subcode) || null };
        return { name, ok: true, httpStatus: response.status, fields: safeFields(data), records: Array.isArray(data?.data) ? data.data.slice(0, 5).map(safeFields) : undefined };
      } catch {
        return { name, ok: false, error: "Request failed or timed out" };
      }
    }));
    return NextResponse.json({ success: true, wabaId: waba, businessId: account.business_manager_id || account.business_id || null, results }, { headers });
  } catch {
    return NextResponse.json({ success: false, message: "Unable to run billing diagnostics." }, { status: 500, headers });
  }
}
