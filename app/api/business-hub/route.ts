import { NextResponse } from "next/server";
import { getSessionContext } from "@/lib/auth/session-context";
import { getConnections } from "@/lib/api/whatsapp/repository";
import { decrypt } from "@/lib/crypto";
import { businessOAuthSettings, getBusinessGrant } from "@/lib/meta/business-access";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: object, status = 200) => NextResponse.json(body, { status, headers });
const validId = (v: unknown) => typeof v === "string" && /^\d{1,30}$/.test(v);
const safeString = (v: unknown) => typeof v === "string" ? v.slice(0, 200) : null;

export async function GET() {
  try {
    const ctx = await getSessionContext();
    if (!ctx) return json({ success: false, message: "Sign in to view Business Hub." }, 401);
    if (ctx.role !== "OWNER") return json({ success: false, message: "Business Hub is currently available to organization owners." }, 403);
    const accounts = await getConnections(ctx.organizationId);
    return json({ success: true, businessAuthConfigured: Boolean(businessOAuthSettings()), accounts: await Promise.all(accounts.map(async a => {
      const grant = await getBusinessGrant(ctx.organizationId,a.business_manager_id || a.business_id || "",ctx.userId);
      return ({
      id: a.id, businessId: a.business_manager_id || a.business_id || null,
      businessName: a.meta_business_name || null, wabaId: a.waba_id,
      phoneNumberId: a.phone_number_id, phoneNumber: a.phone_number,
      displayName: a.display_name, status: a.status, qualityRating: a.quality_rating,
      messagingLimit: a.messaging_limit, webhookStatus: a.webhook_status,
      lastSyncedAt: a.last_synced_at, coexistence: Boolean(a.is_coexistence || a.coexistence_enabled),
      businessAuthorized: Boolean(grant), businessAuthorizedAt: grant?.authorizedAt ?? null, businessExpiresAt: grant?.expiresAt ?? null,
    }); })) });
  } catch {
    return json({ success: false, message: "Unable to load Business Hub." }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const ctx = await getSessionContext();
    if (!ctx || ctx.role !== "OWNER") return json({ success: false, message: "Organization owner access required." }, 403);
    const body = await request.json().catch(() => null);
    if (typeof body?.accountId !== "string" || body.accountId.length > 100) return json({ success: false, message: "Select a connected account." }, 400);
    const accounts = await getConnections(ctx.organizationId);
    const account = accounts.find(a => String(a.id) === body.accountId);
    if (!account || !validId(account.waba_id)) return json({ success: false, message: "Account not found in your organization." }, 404);
    const token = decrypt(account.access_token);
    const businessId = account.business_manager_id || account.business_id || "";
    const grant = await getBusinessGrant(ctx.organizationId,businessId,ctx.userId);
    async function read(path: string, accessToken = token) {
      try {
        const response = await fetch("https://graph.facebook.com/v23.0/" + path, {
          headers: { Authorization: "Bearer " + accessToken }, cache: "no-store",
          redirect: "error", signal: AbortSignal.timeout(8000),
        });
        const data = await response.json();
        if (!response.ok || data?.error) return { ok: false as const, code: Number(data?.error?.code) || null };
        return { ok: true as const, data };
      } catch {
        return { ok: false as const, code: null };
      }
    }
    if (body.action === "phones") {
      if (!grant || !validId(businessId) || !validId(body.wabaId)) return json({success:false,message:"Authorize the business and select a valid WhatsApp account."},400);
      const visible = await read(businessId + "/owned_whatsapp_business_accounts?fields=id&limit=50",grant.token);
      if (!visible.ok || !Array.isArray(visible.data?.data) || !visible.data.data.some((a:any)=>a.id===body.wabaId)) return json({success:false,message:"This WhatsApp account could not be verified in the selected business."},403);
      const phones=await read(body.wabaId+"/phone_numbers?fields=id,display_phone_number,verified_name,quality_rating&limit=50",grant.token);
      if (!phones.ok) return json({success:false,message:"Meta did not grant phone-number access.",code:phones.code},403);
      if (!Array.isArray(phones.data?.data)) return json({success:false,message:"Meta did not return a phone-number list."},502);
      return json({success:true,rows:phones.data.data.filter((n:any)=>validId(n.id)).slice(0,50).map((n:any)=>({id:n.id,number:safeString(n.display_phone_number),name:safeString(n.verified_name),quality:safeString(n.quality_rating),connected:accounts.some(c=>c.waba_id===body.wabaId&&c.phone_number_id===n.id)})),hasMore:Boolean(phones.data?.paging?.next)});
    }
    const today=new Date();
    const endDate=today.toISOString().slice(0,10);
    const startDate=new Date(today.getTime()-90*86400000).toISOString().slice(0,10);
    const invoiceQuery=new URLSearchParams({fields:"id,invoice_id,invoice_date,billing_period,billed_amount_details,payment_status,invoice_type",start_date:startDate,end_date:endDate,limit:"25"});
    const [permissions, waba, business, assets, subscriptions, businessPermissions, invoices, pricing, businessLimit] = await Promise.all([
      read("me/permissions"),
      read(account.waba_id + "?fields=id,name,business_verification_status"),
      validId(businessId) ? read(businessId + "?fields=id,name,verification_status", grant?.token || token) : Promise.resolve(null),
      validId(businessId) ? read(businessId + "/owned_whatsapp_business_accounts?fields=id,name&limit=50", grant?.token || token) : Promise.resolve(null),
      read(account.waba_id + "/subscribed_apps"),
      grant ? read("me/permissions",grant.token) : Promise.resolve(null),
      grant && validId(businessId) ? read(businessId + "/business_invoices?" + invoiceQuery.toString(),grant.token) : Promise.resolve(null),
      grant ? read(account.waba_id + "/pricing_analytics?" + new URLSearchParams({start:String(Math.floor(Date.now()/1000)-7*86400),end:String(Math.floor(Date.now()/1000)),granularity:"DAILY",metric_types:JSON.stringify(["COST"])}).toString(),grant.token) : Promise.resolve(null),
      grant && validId(businessId) ? read(businessId+"?fields=whatsapp_business_manager_messaging_limit",grant.token):Promise.resolve(null),
    ]);
    const granted = permissions.ok && Array.isArray(permissions.data?.data) ? permissions.data.data.filter((p: any) => p.status === "granted").map((p: any) => p.permission).filter((p: unknown) => typeof p === "string" && /^[a-z_]+$/.test(p)) : null;
    const appId = process.env.NEXT_PUBLIC_META_APP_ID;
    const subscribed = subscriptions.ok && Array.isArray(subscriptions.data?.data) && appId
      ? subscriptions.data.data.some((row: any) => String(row?.whatsapp_business_api_data?.id || "") === appId) ? true
        : subscriptions.data?.paging?.next ? null : false
      : null;
    const ownedAssets = assets?.ok && Array.isArray(assets.data?.data) ? assets.data.data.filter((a: any) => validId(a.id)).map((a: any) => ({ id: a.id, name: safeString(a.name), connected: accounts.some(c => c.waba_id === a.id && (c.business_manager_id || c.business_id) === businessId) })) : [];
    const invoiceRows = invoices?.ok && Array.isArray(invoices.data?.data) ? invoices.data.data.slice(0,25).map((i:any)=>({
      id:safeString(i.id), number:safeString(i.invoice_id), date:safeString(i.invoice_date), period:safeString(i.billing_period),
      status:safeString(i.payment_status), type:safeString(i.invoice_type),
      currency:safeString(i.billed_amount_details?.currency),
      total:typeof i.billed_amount_details?.total_amount==="number" ? String(i.billed_amount_details.total_amount) : safeString(i.billed_amount_details?.total_amount),
    })) : [];
    return json({
      invoiceHistory:grant ? {ok:invoices?.ok===true && Array.isArray(invoices.data?.data),rows:invoiceRows,startDate,endDate,hasMore:invoices?.ok ? Boolean(invoices.data?.paging?.next):false,code:invoices && !invoices.ok ? invoices.code:null}:null,
      success: true, checkedAt: new Date().toISOString(),
      permissions: granted,
      businessPermission: grant ? (businessPermissions?.ok && Array.isArray(businessPermissions.data?.data) ? businessPermissions.data.data.some((p:any)=>p.permission==="business_management" && p.status==="granted") : null) : granted ? granted.includes("business_management") : null,
      separateBusinessAccess: Boolean(grant),
      billingChecks: grant ? { invoices: invoices?.ok ? {ok:true, count:Array.isArray(invoices.data?.data) ? invoices.data.data.length : null} : {ok:false,code:invoices?.code ?? null}, pricing: pricing?.ok ? {ok:true, hasCost:Array.isArray(pricing.data?.data) && pricing.data.data.some((r:any)=>Array.isArray(r?.data_points) && r.data_points.some((p:any)=>typeof p.cost==="number"))} : {ok:false,code:pricing?.code ?? null} } : null,
      waba: waba.ok ? { ok: true, name: safeString(waba.data.name), verification: safeString(waba.data.business_verification_status) } : { ok: false, code: waba.code },
      business: business?.ok ? { ok: true, name: safeString(business.data.name), verification: safeString(business.data.verification_status), messagingLimit: businessLimit?.ok ? safeString(businessLimit.data.whatsapp_business_manager_messaging_limit) : null } : { ok: false, code: business?.code ?? null },
      assets: { ok: assets?.ok === true, rows: ownedAssets, hasMore: assets?.ok ? Boolean(assets.data?.paging?.next) : false, code: assets && !assets.ok ? assets.code : null },
      subscribed,
    });
  } catch {
    return json({ success: false, message: "Unable to check this account. Please try again." }, 500);
  }
}
