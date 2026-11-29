import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { getSessionContext } from "@/lib/auth/session-context";
import { getConnections } from "@/lib/api/whatsapp/repository";
import { businessOAuthSettings, saveBusinessGrant } from "@/lib/meta/business-access";

export async function GET(req:NextRequest) {
  const settings=businessOAuthSettings();
  if (!settings) return new NextResponse("Business authorization is not configured.",{status:503});
  const finish=(status:string)=>{
    const url=new URL("/business-hub",settings.origin);url.searchParams.set("businessAuth",status);
    const res=NextResponse.redirect(url);
    res.headers.set("Cache-Control","no-store");
    res.cookies.set("dispezo_business_oauth","",{httpOnly:true,secure:true,sameSite:"lax",path:"/api/business-hub/authorize/callback",maxAge:0});
    return res;
  };
  try {
    const ctx=await getSessionContext();
    if (!ctx || ctx.role!=="OWNER") return finish("session");
    const [payload,signature]=String(req.cookies.get("dispezo_business_oauth")?.value||"").split(".");
    if (!payload || !signature || !/^[a-f0-9]{64}$/.test(signature)) return finish("state");
    const expected=createHmac("sha256",settings.secret).update(payload).digest();
    if (!timingSafeEqual(expected,Buffer.from(signature,"hex"))) return finish("state");
    const state=JSON.parse(Buffer.from(payload,"base64url").toString());
    if (state.nonce!==req.nextUrl.searchParams.get("state") || state.org!==ctx.organizationId || state.user!==ctx.userId || state.expires<Date.now()) return finish("state");
    const code=req.nextUrl.searchParams.get("code");
    if (!code || req.nextUrl.searchParams.has("error")) return finish("cancelled");
    const accounts=await getConnections(ctx.organizationId);
    if (!/^\d{1,30}$/.test(state.business) || !accounts.some(a=>(a.business_manager_id||a.business_id)===state.business)) return finish("business");
    const graph="https://graph.facebook.com/"+settings.version;
    const tokenUrl=new URL(graph+"/oauth/access_token");
    tokenUrl.search=new URLSearchParams({client_id:settings.appId,client_secret:settings.secret,redirect_uri:settings.redirect,code}).toString();
    const exchange=await fetch(tokenUrl,{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});
    const grant=await exchange.json();
    if (!exchange.ok || typeof grant.access_token!=="string") return finish("exchange");
    const read=async(path:string)=>{
      const res=await fetch(graph+"/"+path,{headers:{Authorization:"Bearer "+grant.access_token},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
      const data=await res.json();
      return res.ok && !data.error ? data : null;
    };
    const [permissions,business]=await Promise.all([read("me/permissions"),read(state.business+"?fields=id,name")]);
    if (!Array.isArray(permissions?.data) || !permissions.data.some((p:any)=>p.permission==="business_management" && p.status==="granted")) return finish("permission");
    if (String(business?.id||"")!==state.business) return finish("business");
    const seconds=Number(grant.expires_in);
    const expires=Number.isFinite(seconds)&&seconds>0&&seconds<315360000?new Date(Date.now()+seconds*1000):null;
    await saveBusinessGrant(ctx.organizationId,state.business,ctx.userId,grant.access_token,expires);
    return finish("success");
  } catch { return finish("failed"); }
}
