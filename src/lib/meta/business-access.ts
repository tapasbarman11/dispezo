import pool from "@/lib/db";
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "crypto";

function key() {
  const secret = process.env.ENCRYPTION_KEY;
  if (!secret) throw new Error("Encryption is not configured.");
  return createHash("sha256").update("meta-business-access:v1:" + secret).digest();
}
function aad(org: string, business: string, user: string) {
  return Buffer.from(JSON.stringify([org,business,user]));
}
export async function readBusinessGrant(org: string, business: string, user: string) {
  const result = await pool.query("SELECT encrypted_token,expires_at,authorized_at FROM meta_business_authorizations WHERE organization_id=$1 AND business_id=$2 AND authorized_by_user_id=$3", [org,business,user]);
  return result.rows[0] || null;
}
export async function getBusinessGrant(org: string, business: string, user: string) {
  try {
    const row = await readBusinessGrant(org,business,user);
    if (!row || (row.expires_at && new Date(row.expires_at).getTime() <= Date.now())) return null;
    const [iv,tag,encrypted] = String(row.encrypted_token).split(":");
    const cipher = createDecipheriv("aes-256-gcm",key(),Buffer.from(iv,"hex"));
    cipher.setAAD(aad(org,business,user));
    cipher.setAuthTag(Buffer.from(tag,"hex"));
    return { token: Buffer.concat([cipher.update(Buffer.from(encrypted,"hex")),cipher.final()]).toString("utf8"), authorizedAt:row.authorized_at, expiresAt:row.expires_at };
  } catch { return null; }
}
export async function saveBusinessGrant(org:string,business:string,user:string,token:string,expiresAt:Date|null) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(aad(org,business,user));
  const encrypted = Buffer.concat([cipher.update(token,"utf8"),cipher.final()]);
  const sealed = [iv,cipher.getAuthTag(),encrypted].map(v=>v.toString("hex")).join(":");
  await pool.query("INSERT INTO meta_business_authorizations (organization_id,business_id,authorized_by_user_id,encrypted_token,expires_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (organization_id,business_id,authorized_by_user_id) DO UPDATE SET encrypted_token=EXCLUDED.encrypted_token,expires_at=EXCLUDED.expires_at,authorized_at=NOW()",[org,business,user,sealed,expiresAt]);
}
export async function removeBusinessGrant(org:string,business:string,user:string) {
  await pool.query("DELETE FROM meta_business_authorizations WHERE organization_id=$1 AND business_id=$2 AND authorized_by_user_id=$3",[org,business,user]);
}
export function businessOAuthSettings() {
  const appId=process.env.META_APP_ID;
  const secret=process.env.META_APP_SECRET;
  const config=process.env.META_BUSINESS_CONFIG_ID;
  const site=process.env.NEXTAUTH_URL;
  if (!appId || !secret || !config || !site || !/^\d+$/.test(config) || config===process.env.NEXT_PUBLIC_META_CONFIG_ID || !process.env.ENCRYPTION_KEY) return null;
  const origin=new URL(site).origin;
  if (!origin.startsWith("https://")) return null;
  return {appId,secret,config,origin,redirect:origin+"/api/business-hub/authorize/callback",version:"v23.0"};
}
