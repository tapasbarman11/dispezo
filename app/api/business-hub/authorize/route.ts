import { NextRequest, NextResponse } from "next/server";
import { randomBytes, createHmac } from "crypto";
import { getSessionContext } from "@/lib/auth/session-context";
import { getConnections } from "@/lib/api/whatsapp/repository";
import { businessOAuthSettings, readBusinessGrant, removeBusinessGrant } from "@/lib/meta/business-access";

const headers={"Cache-Control":"private, no-store"};
const json=(body:object,status=200)=>NextResponse.json(body,{status,headers});
export async function POST(req:NextRequest) {
  try {
    if (req.headers.get("origin") !== req.nextUrl.origin && req.headers.get("origin") !== new URL(process.env.NEXTAUTH_URL || req.nextUrl.origin).origin) return json({success:false,message:"Invalid request origin."},403);
    const ctx=await getSessionContext();
    if (!ctx || ctx.role!=="OWNER") return json({success:false,message:"Organization owner access required."},403);
    const body=await req.json().catch(()=>null);
    const accounts=await getConnections(ctx.organizationId);
    const account=accounts.find(a=>String(a.id)===body?.accountId);
    const business=account?.business_manager_id || account?.business_id || "";
    if (!account || !/^\d{1,30}$/.test(business)) return json({success:false,message:"No valid connected business portfolio."},400);
    if (body.action==="remove") {
      await removeBusinessGrant(ctx.organizationId,business,ctx.userId);
      return json({success:true});
    }
    if (body.action!=="start") return json({success:false,message:"Invalid action."},400);
    const settings=businessOAuthSettings();
    if (!settings) return json({success:false,message:"Separate Meta business login configuration is not set up yet."},503);
    // Confirm the migration has been applied before starting OAuth.
    await readBusinessGrant(ctx.organizationId,business,ctx.userId);
    const nonce=randomBytes(32).toString("hex");
    const payload=Buffer.from(JSON.stringify({nonce,org:ctx.organizationId,user:ctx.userId,business,expires:Date.now()+600000})).toString("base64url");
    const signature=createHmac("sha256",settings.secret).update(payload).digest("hex");
    const url=new URL("https://www.facebook.com/"+settings.version+"/dialog/oauth");
    url.search=new URLSearchParams({client_id:settings.appId,config_id:settings.config,redirect_uri:settings.redirect,response_type:"code",state:nonce,auth_type:"rerequest"}).toString();
    const res=json({success:true,url:url.toString()});
    res.cookies.set("dispezo_business_oauth",payload+"."+signature,{httpOnly:true,secure:true,sameSite:"lax",path:"/api/business-hub/authorize/callback",maxAge:600});
    return res;
  } catch { return json({success:false,message:"Unable to manage business authorization. Check database setup and configuration."},500); }
}
