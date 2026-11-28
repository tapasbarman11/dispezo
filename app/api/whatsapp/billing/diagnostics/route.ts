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
    const business = String(account.business_manager_id || account.business_id || "");
    const end = Math.floor(Date.now() / 1000);
    const start = end - 30 * 86400;
    const pricingQuery = new URLSearchParams({ start: String(start), end: String(end), granularity: "DAILY", metric_types: JSON.stringify(["COST", "VOLUME"]), dimensions: JSON.stringify(["PRICING_CATEGORY", "PRICING_TYPE", "COUNTRY"]) });
    // Restrict the known pilot payment account to its exact connected WABA and business.
    const pilotPayment = waba === "520296944503313" && business === "1321025535904590" ? "1622478035030876" : null;
    const redact = (value: unknown) => typeof value === "string" ? value.split(token).join("[redacted]").replace(/(?:EAA|EAAB)[A-Za-z0-9_-]{15,}/g, "[redacted]").replace(/(access_token|appsecret_proof|client_secret)\s*[=:]\s*[^\s&,]+/gi, "$1=[redacted]").slice(0, 600) : undefined;
    const probes = [
      ["account", "?fields=id,currency"],
      ["tokenPermissions", "/permissions", "me"],
      ["pricingAnalyticsField", "?fields=" + encodeURIComponent("pricing_analytics.start(" + start + ").end(" + end + ").granularity(DAILY)")],
      ["pricingAnalyticsV24", "/pricing_analytics?" + pricingQuery.toString(), waba, "v24.0"],
      ["primaryFundingV24", "?fields=primary_funding_id", waba, "v24.0"],
      ["assignedUsers", "/assigned_users" + (/^\d+$/.test(business) ? "?business=" + business : "")],
      ...(pilotPayment ? [
        ["paymentAccount", "?fields=id,currency,balance", pilotPayment],
        ["paymentTransactions", "/transactions?limit=5", pilotPayment],
        ["paymentMethods", "/payment_methods?limit=5", pilotPayment],
      ] : []),
      ["primaryFunding", "?fields=primary_funding_id"],
      ["paymentConfiguration", "/payment_configuration"],
      ["paymentConfigurations", "/payment_configurations"],
      ["prepaidBalanceField", "?fields=prepaid_balance"],
      ["availableFundsField", "?fields=available_funds"],
      ["pricingAnalytics", "/pricing_analytics?" + pricingQuery.toString()],
      ["activities", "/activities?limit=25"],
      ["subscribedApps", "/subscribed_apps"],
      ...(/^\d+$/.test(business) ? [["businessInvoices", "/business_invoices?limit=10", business]] : []),
    ];
    const results = await Promise.all(probes.map(async ([name, suffix, asset = waba, version = "v23.0"]) => {
      try {
        const response = await fetch("https://graph.facebook.com/" + version + "/" + asset + suffix, {
          headers: { Authorization: "Bearer " + token },
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        const data = await response.json();
        if (!response.ok || data?.error) return { name, ok: false, httpStatus: response.status, errorCode: Number(data?.error?.code) || null, errorSubcode: Number(data?.error?.error_subcode) || null, errorMessage: redact(data?.error?.message), errorUserTitle: redact(data?.error?.error_user_title), errorUserMessage: redact(data?.error?.error_user_msg) };
        const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.pricing_analytics?.data) ? data.pricing_analytics.data : [];
        const points = rows.flatMap((row: any) => Array.isArray(row?.data_points) ? row.data_points : []);
        const safeEnum = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_]{1,80}$/.test(v) ? v : undefined;
        return { name, ok: true, httpStatus: response.status, fields: safeFields(data),
          returnedKeys: Object.keys(data).filter(k => k !== "paging"),
          recordCount: rows.length,
          hasMore: Boolean(data?.paging?.next),
          records: rows.slice(0, 25).map((row: any) => ({
            ...(name === "paymentMethods" || name === "assignedUsers" ? {} : safeFields(row)),
            permission: name === "tokenPermissions" ? safeEnum(row?.permission) : undefined,
            keys: Object.keys(row || {}),
            event_type: safeEnum(row?.event_type),
            activity_type: safeEnum(row?.activity_type),
            event: safeEnum(row?.event),
            action: safeEnum(row?.action),
            amount: typeof row?.amount === "number" ? row.amount : undefined,
            total_amount: typeof row?.total_amount === "number" ? row.total_amount : undefined,
          })),
          pricing: name.startsWith("pricingAnalytics") ? {
            pointCount: points.length,
            cost: points.some((p: any) => typeof p.cost === "number") ? points.reduce((sum: number, p: any) => sum + (typeof p.cost === "number" ? p.cost : 0), 0) : null,
            volume: points.some((p: any) => typeof p.volume === "number") ? points.reduce((sum: number, p: any) => sum + (typeof p.volume === "number" ? p.volume : 0), 0) : null,
            sample: points.slice(0, 10).map((p: any) => ({start: p.start, end: p.end, cost: p.cost, volume: p.volume, pricing_category: safeEnum(p.pricing_category), pricing_type: safeEnum(p.pricing_type), country: safeEnum(p.country)})),
          } : undefined
        };
      } catch {
        return { name, ok: false, error: "Request failed or timed out" };
      }
    }));
    return NextResponse.json({ success: true, diagnosticsVersion: 3, wabaId: waba, businessId: account.business_manager_id || account.business_id || null, results }, { headers });
  } catch {
    return NextResponse.json({ success: false, message: "Unable to run billing diagnostics." }, { status: 500, headers });
  }
}
