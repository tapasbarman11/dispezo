"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, MessageCircle, Users, RefreshCw, CheckCircle2, AlertCircle, ExternalLink, ShieldCheck } from "lucide-react";
import WhatsAppConnectButton from "@/components/whatsapp/WhatsAppConnectButton";
import { PageHeader } from "@/components/ui/page-header";

type Account = { id: string; businessId: string | null; businessName: string | null; wabaId: string; phoneNumberId: string; phoneNumber: string; displayName: string; status: string; qualityRating: string; messagingLimit: string; webhookStatus: string; lastSyncedAt: string | null; coexistence: boolean; businessAuthorized: boolean; businessAuthorizedAt:string|null; businessExpiresAt:string|null };
type Phone = {id:string;number:string|null;name:string|null;quality:string|null;connected:boolean};
type PhoneResult = {loading:boolean;rows?:Phone[];hasMore?:boolean;error?:string};
type Invoice = {id:string|null;number:string|null;date:string|null;period:string|null;status:string|null;type:string|null;currency:string|null;total:string|null};
type Live = { checkedAt: string; permissions: string[] | null; waba: {ok: boolean; name?: string; verification?: string; code?: number}; business: {ok: boolean; name?: string; verification?: string; messagingLimit?:string|null; code?: number}; assets: {ok: boolean; rows: {id:string;name:string|null;connected:boolean}[]; hasMore:boolean; code?:number}; subscribed: boolean|null; businessPermission: boolean|null; separateBusinessAccess: boolean; invoiceHistory:{ok:boolean;rows:Invoice[];startDate:string;endDate:string;hasMore:boolean;code?:number|null}|null; billingChecks: {invoices:{ok:boolean;count?:number|null;code?:number};pricing:{ok:boolean;hasCost?:boolean;code?:number}}|null };
const panel = "glass rounded-2xl p-5 shadow-[var(--shadow-card)]";
const action = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:text-brand-purple hover:border-brand-purple/40 disabled:opacity-50";
function Badge({ value, good }: {value:string;good?:boolean}) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[11px] font-semibold ${good === true ? "bg-emerald-50 text-emerald-700" : good === false ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>{value}</span>;
}
function Health({ title, detail, state }: {title:string;detail:string;state:boolean|null}) {
  return <div className="flex items-center justify-between gap-3 py-3 border-b border-slate-100 last:border-0"><div className="flex items-start gap-2.5">{state === true ? <CheckCircle2 className="size-4 mt-0.5 text-emerald-600 shrink-0"/> : <AlertCircle className={`size-4 mt-0.5 shrink-0 ${state === false ? "text-amber-600" : "text-slate-400"}`}/>}<div><p className="text-sm font-semibold">{title}</p><p className="text-xs text-slate-500 mt-0.5">{detail}</p></div></div><Badge value={state === true ? "Verified" : state === false ? "Action required" : "Not checked"} good={state ?? undefined}/></div>;
}
const stamp = (v: string|null) => v ? new Date(v).toLocaleString() : "Not available";
export default function BusinessHubPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [live, setLive] = useState<Live|null>(null);
  const [checkError, setCheckError] = useState("");
  const [authConfigured,setAuthConfigured]=useState(false);
  const [authBusy,setAuthBusy]=useState(false);
  const [authMessage,setAuthMessage]=useState("");
  const [phones,setPhones]=useState<Record<string,PhoneResult>>({});
  const [expanded,setExpanded]=useState<string[]>([]);
  const phoneBusy=Object.values(phones).some(p=>p.loading);
  useEffect(()=>{const url=new URL(window.location.href);const status=url.searchParams.get("businessAuth");if(status){const messages:Record<string,string>={success:"Business access authorized. Run Check account to verify it.",permission:"Meta did not grant business_management. Check the configuration and app access level.",business:"Meta did not allow access to the selected business. Select the matching portfolio.",cancelled:"Authorization cancelled.",state:"Authorization session expired. Please try again.",session:"Sign in again before authorizing.",exchange:"Meta could not exchange the authorization code. Check the configuration and redirect URI.",failed:"Authorization could not be saved. Check the setup and try again."};setAuthMessage(messages[status]||"Authorization could not be completed.");url.searchParams.delete("businessAuth");window.history.replaceState(null,"",url.pathname+url.search+url.hash);}},[]);
  const load = useCallback(async () => {
    setLoading(true); setError(""); setLive(null); setCheckError(""); setPhones({}); setExpanded([]);
    try {
      const res = await fetch("/api/business-hub", {cache:"no-store"});
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || "Unable to load accounts.");
      setAuthConfigured(Boolean(data.businessAuthConfigured));
      const rows: Account[] = data.accounts || [];
      setAccounts(rows);
      setSelected(old => rows.some(a => a.id === old) ? old : rows[0]?.id || "");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load accounts."); setAccounts([]); setSelected(""); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const account = accounts.find(a => a.id === selected);
  const businessCount = new Set(accounts.map(a => a.businessId).filter(Boolean)).size;
  const wabaCount = new Set(accounts.map(a => a.wabaId).filter(Boolean)).size;
  const billingUrl = useMemo(() => {
    const url = new URL("https://business.facebook.com/latest/billing_hub/accounts/");
    if (account?.wabaId && /^\d+$/.test(account.wabaId)) url.searchParams.set("asset_id", account.wabaId);
    if (account?.businessId && /^\d+$/.test(account.businessId)) url.searchParams.set("business_id", account.businessId);
    return url.toString();
  }, [account]);
  async function check() {
    if (!account || checking || phoneBusy) return;
    setChecking(true); setLive(null); setCheckError(""); setPhones({}); setExpanded([]);
    try {
      const res = await fetch("/api/business-hub", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accountId:account.id}),cache:"no-store"});
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.message || "Unable to check account.");
      setLive(data);
    } catch(e) { setCheckError(e instanceof Error ? e.message : "Unable to check account."); }
    finally { setChecking(false); }
  }
  async function authorize(actionType:"start"|"remove") {
    if(!account || authBusy || checking || phoneBusy) return;
    if(actionType==="remove" && !confirm("Remove the separate business authorization from Dispezo? WhatsApp messaging will stay connected.")) return;
    setAuthBusy(true);setAuthMessage("");
    try {
      const res=await fetch("/api/business-hub/authorize",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accountId:account.id,action:actionType})});
      const data=await res.json();
      if(!res.ok || !data.success) throw new Error(data.message||"Business authorization failed.");
      if(actionType==="start"){window.location.assign(data.url);return;}
      await load();setAuthMessage("Business access removed from Dispezo.");
    }catch(e){setAuthMessage(e instanceof Error?e.message:"Business authorization failed.");}
    finally{setAuthBusy(false);}
  }
  async function togglePhones(wabaId:string) {
    if(!account || checking || authBusy || phones[wabaId]?.loading) return;
    if(expanded.includes(wabaId)){setExpanded(old=>old.filter(id=>id!==wabaId));return;}
    setExpanded(old=>[...old,wabaId]);
    if(phones[wabaId]?.rows) return;
    setPhones(old=>({...old,[wabaId]:{loading:true}}));
    try {
      const res=await fetch("/api/business-hub",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"phones",accountId:account.id,wabaId}),cache:"no-store"});
      const data=await res.json();
      if(!res.ok||!data.success)throw new Error(data.message||"Unable to load phone numbers.");
      setPhones(old=>({...old,[wabaId]:{loading:false,rows:data.rows,hasMore:data.hasMore}}));
    }catch(e){setPhones(old=>({...old,[wabaId]:{loading:false,error:e instanceof Error?e.message:"Unable to load phone numbers."}}));}
  }
  const permission = (name:string) => name==="business_management" ? live?.businessPermission ?? null : live?.permissions ? live.permissions.includes(name) : null;
  return <div className="space-y-4">
    <PageHeader eyebrow="Integration" title="Business Hub" description="View your connected Meta business assets and check account health." actions={<button className={action} onClick={load} disabled={loading || checking || authBusy || phoneBusy}><RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`}/>Refresh</button>}/>
    {loading ? <section className={panel}><p className="text-sm text-slate-500">Loading connected accounts…</p></section> : error ? <section className={panel}><p role="alert" className="text-sm text-red-600">{error}</p></section> : <>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[{label:"Business portfolios",value:businessCount,icon:Building2},{label:"WhatsApp accounts",value:wabaCount,icon:MessageCircle},{label:"Connected phone records",value:accounts.length,icon:Users}].map(m => <section key={m.label} className={panel}><div className="flex items-center justify-between"><span className="text-xs font-semibold text-slate-500">{m.label}</span><m.icon className="size-5 text-brand-purple"/></div><p className="text-2xl font-bold mt-2">{m.value}</p><p className="text-[11px] text-slate-400 mt-1">From saved connections</p></section>)}
      </div>
      {!account ? <section className={panel}><h2 className="font-semibold">Connect your first WhatsApp account</h2><p className="text-sm text-slate-500 mt-1 mb-4">Your business assets will appear here once connected.</p><Link className={action} href="/whatsapp">Go to WhatsApp Connection</Link></section> : <>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><h2 className="text-sm font-bold">Business assets</h2><Link className={action} href="/whatsapp">Manage connections</Link></div>
          <label className="block text-xs font-semibold text-slate-500 mb-1" htmlFor="hub-account">Select account</label>
          <select id="hub-account" className="w-full sm:max-w-md h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm" value={selected} disabled={checking || authBusy || phoneBusy} onChange={e=>{setSelected(e.target.value);setLive(null);setCheckError("");setPhones({});setExpanded([]);}}>{accounts.map(a=><option key={a.id} value={a.id}>{a.businessName || a.displayName || "WhatsApp account"} — {a.phoneNumber || a.wabaId}</option>)}</select>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-5">
            {[["Business portfolio",live?.business.name || account.businessName || "Unknown",account.businessId],["WhatsApp account",live?.waba.name || account.displayName || "Unknown",account.wabaId],["Phone number",account.phoneNumber,account.phoneNumberId],["Connection",account.status || "Unknown",account.coexistence ? "Coexistence" : null]].map(([label,value,sub])=><div key={label} className="min-w-0"><p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">{label}</p><p className="text-sm font-semibold mt-1 break-words">{value || "Unavailable"}</p>{sub && <p className="text-xs text-slate-500 mt-1 break-all">{sub}</p>}</div>)}
          </div>
          <div className="flex flex-wrap gap-2 mt-4"><a className={action} href={billingUrl} target="_blank" rel="noopener noreferrer">Meta Billing <ExternalLink className="size-3.5"/></a>{account.businessId && /^\d+$/.test(account.businessId) && <a className={action} href={"https://business.facebook.com/settings/?business_id="+account.businessId} target="_blank" rel="noopener noreferrer">Business settings <ExternalLink className="size-3.5"/></a>}</div>
        </section>
        <section className={panel}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-sm font-bold flex items-center gap-2"><Building2 className="size-5 text-brand-purple"/>Meta Business Access <Badge value={account.businessAuthorized?"Authorized":"Not authorized"} good={account.businessAuthorized || undefined}/></h2><p className="text-xs text-slate-500 mt-1">Separate authorization for business assets. Your WhatsApp messaging connection is not replaced.</p></div>
            <div className="flex flex-wrap gap-2"><button className="rounded-lg bg-gradient-to-r from-[#6d28d9] to-[#3b82f6] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50" disabled={!authConfigured || !account.businessId || authBusy || checking || phoneBusy} onClick={()=>authorize("start")}>{authBusy?"Please complete authorization…":account.businessAuthorized?"Reauthorize business access":"Authorize Meta Business Access"}</button>{account.businessAuthorized && <button className={action} disabled={authBusy || checking || phoneBusy} onClick={()=>authorize("remove")}>Remove access from Dispezo</button>}</div>
          </div>
          {!authConfigured && <p className="text-xs text-amber-700 mt-3">Separate Meta login configuration is not set up yet.</p>}
          {account.businessAuthorized && <p className="text-xs text-slate-500 mt-3">Authorized {stamp(account.businessAuthorizedAt)} · {account.businessExpiresAt ? "Expires "+stamp(account.businessExpiresAt) : "Expiry not reported by Meta"}</p>}
          {authMessage && <p role="status" className="text-xs text-slate-700 mt-3">{authMessage}</p>}
        </section>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <section className={panel}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><ShieldCheck className="size-5 text-brand-purple"/><h2 className="text-sm font-bold">Account health</h2></div><button className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-[#6d28d9] to-[#3b82f6] px-4 py-2 text-xs font-semibold text-white disabled:opacity-60" onClick={check} disabled={checking || loading || authBusy || phoneBusy}><RefreshCw className={`size-3.5 ${checking?"animate-spin":""}`}/>{checking?"Checking…":"Check account"}</button></div>
            <p className="text-xs text-slate-500 mt-2">{live ? "Checked: "+stamp(live.checkedAt) : "Run a live check to verify access with Meta."}</p>
            {checkError && <p role="alert" className="mt-2 text-xs text-red-600">{checkError}</p>}
            <div className="mt-2">
              <Health title="WhatsApp account access" detail={live?.waba.ok ? "Account details retrieved from Meta." : "Verifies access to the selected WhatsApp account."} state={live ? live.waba.ok : null}/>
              <Health title="Messaging permission" detail="whatsapp_business_messaging" state={permission("whatsapp_business_messaging")}/>
              <Health title="WhatsApp management" detail="whatsapp_business_management" state={permission("whatsapp_business_management")}/>
              <Health title="Business management" detail={permission("business_management")===false?"Not granted in this connection. Additional Meta authorization may be required.":"business_management"} state={permission("business_management")}/>
              <Health title="Business portfolio access" detail={live?.business.ok ? "Portfolio details retrieved from Meta." : "Verifies access to the saved business portfolio."} state={live ? live.business.ok : null}/>
              <Health title="Webhook subscription" detail="Checks whether this app is subscribed to the selected WABA." state={live?.subscribed ?? null}/>
            </div>
            <div className="mt-3 pt-3 border-t border-slate-200 grid grid-cols-2 gap-3 text-xs"><div><p className="text-slate-500">Saved quality rating</p><p className="font-semibold mt-1">{account.qualityRating || "Unknown"}</p></div><div><p className="text-slate-500">{live?.business.messagingLimit ? "Live portfolio messaging limit" : "Saved messaging limit"}</p><p className="font-semibold mt-1">{live?.business.messagingLimit || account.messagingLimit || "Unknown"}</p></div><div><p className="text-slate-500">Saved webhook status</p><p className="font-semibold mt-1">{account.webhookStatus || "Unknown"}</p></div><div><p className="text-slate-500">Last account sync</p><p className="font-semibold mt-1">{stamp(account.lastSyncedAt)}</p></div></div>
          </section>
          <section className={panel}>
            <h2 className="text-sm font-bold">Discover business assets</h2>
            <p className="text-xs text-slate-500 mt-1">WhatsApp accounts owned by the selected business portfolio and visible to the current Meta authorization.</p>
            {!live ? <p className="text-sm text-slate-500 mt-5">Run Check account to discover available assets.</p> : !live.assets.ok ? <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">Asset discovery is unavailable for this connection. Check the business permission and asset access in Meta.{live.assets.code ? " Meta error: "+live.assets.code+"." : ""}</div> : live.assets.rows.length===0 ? <p className="text-sm text-slate-500 mt-4">Meta returned no visible owned WhatsApp accounts.</p> : <div className="mt-3 divide-y divide-slate-100">{live.assets.rows.map(a=><div key={a.id} className="py-3">
              <div className="flex items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm font-semibold break-words">{a.name || "WhatsApp account"}</p><p className="text-xs text-slate-500 break-all">{a.id}</p></div><Badge value={a.connected?"Connected":"Not connected"} good={a.connected || undefined}/></div>
              {live.separateBusinessAccess && <button className="mt-2 text-xs font-semibold text-brand-purple hover:underline disabled:opacity-50" disabled={phones[a.id]?.loading || checking || authBusy} onClick={()=>togglePhones(a.id)}>{phones[a.id]?.loading?"Loading phone numbers…":expanded.includes(a.id)?"Hide phone numbers":"View phone numbers"}</button>}
              {expanded.includes(a.id) && <div className="mt-2 rounded-lg border border-slate-100 bg-white/70 px-3 py-1">
                {phones[a.id]?.error && <p className="py-2 text-xs text-amber-700">{phones[a.id].error} Close and reopen to retry.</p>}
                {phones[a.id]?.rows?.length===0 && <p className="py-2 text-xs text-slate-500">No visible phone numbers returned.</p>}
                {phones[a.id]?.rows?.map(n=><div key={n.id} className="py-2 border-b border-slate-100 last:border-0"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold">{n.number || "Number unavailable"}</p><Badge value={n.connected?"Connected":"Not connected"} good={n.connected || undefined}/></div><p className="text-xs text-slate-500 break-all">{n.name || "Name unavailable"} · ID {n.id}</p><p className="text-xs mt-1">Quality: {n.quality || "Unknown"}</p></div>)}
                {phones[a.id]?.hasMore && <p className="py-2 text-xs text-slate-500">Showing first 50 numbers.</p>}
              </div>}
            </div>)}{live.assets.hasMore && <p className="text-xs text-slate-500 pt-3">Showing the first page of up to 50 accounts.</p>}</div>}
            <div className="mt-5 border-t border-slate-100 pt-4"><p className="text-xs font-semibold">Business verification</p><p className="text-sm mt-1">{live?.business.verification || live?.waba.verification || "Not available"}</p><p className="text-xs text-slate-500 mt-3">Billing access is tested only with separate business authorization. No wallet balance is inferred.</p>{live?.billingChecks && <div className="mt-3 space-y-2 text-xs"><p>Invoice API: {live.billingChecks.invoices.ok ? (live.billingChecks.invoices.count ? "Record found" : "Accessible, no record returned") : "Unavailable"+(live.billingChecks.invoices.code ? " (Meta error "+live.billingChecks.invoices.code+")":"")}</p><p>Pricing analytics: {live.billingChecks.pricing.ok ? (live.billingChecks.pricing.hasCost ? "Cost data returned" : "No cost data returned") : "Unavailable"+(live.billingChecks.pricing.code ? " (Meta error "+live.billingChecks.pricing.code+")":"")}</p></div>}</div>
          </section>
        </div>
        {live?.separateBusinessAccess && live.assets.ok && live.assets.rows.some(a=>!a.connected) && <section className={panel}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-bold">Connect another WhatsApp account</h2><p className="text-xs text-slate-500 mt-1">Use existing Meta Embedded Signup to choose a new account or number. Plan limits apply. Do not select an already connected number.</p></div><WhatsAppConnectButton compact addOnly label="Connect another account" onConnected={load}/></div></section>}
        <section className={panel}>
          <div className="flex flex-wrap justify-between items-center gap-3"><div><h2 className="text-sm font-bold">Business invoice history</h2><p className="text-xs text-slate-500 mt-1">Eligible Meta business-level invoices (including non-WhatsApp invoices), not prepaid recharge transactions.</p></div><a className={action} href={billingUrl} target="_blank" rel="noopener noreferrer">Meta Billing <ExternalLink className="size-3.5"/></a></div>
          {!live?.invoiceHistory ? <p className="text-sm text-slate-500 mt-4">Authorize business access and run Check account to view eligible invoices.</p>:!live.invoiceHistory.ok?<p className="mt-4 text-xs text-amber-700">Invoice history is unavailable{live.invoiceHistory.code ? " (Meta error "+live.invoiceHistory.code+")":""}.</p>:<>
            <p className="text-xs text-slate-500 mt-4">{live.invoiceHistory.startDate} to {live.invoiceHistory.endDate} · first 25 records</p>
            {live.invoiceHistory.rows.length===0?<p className="text-sm text-slate-500 mt-3">No eligible invoices returned for this period.</p>:<div className="overflow-x-auto mt-3"><table className="w-full text-left text-xs"><thead className="text-slate-500 border-b border-slate-200"><tr>{["Invoice","Date / period","Type","Amount","Payment status"].map(s=><th key={s} className="py-2 pr-3 font-semibold">{s}</th>)}</tr></thead><tbody>{live.invoiceHistory.rows.map((i,k)=><tr key={i.id||k} className="border-b border-slate-100"><td className="py-3 pr-3">{i.number||i.id||"Unavailable"}</td><td className="py-3 pr-3">{i.date||i.period||"Unavailable"}</td><td className="py-3 pr-3">{i.type||"Unavailable"}</td><td className="py-3 pr-3">{i.total!==null ? [i.currency,i.total].filter(Boolean).join(" ") : "Unavailable"}</td><td className="py-3 pr-3">{i.status||"Unavailable"}</td></tr>)}</tbody></table></div>}
            {live.invoiceHistory.hasMore && <p className="mt-2 text-xs text-slate-500">More records exist in Meta Billing.</p>}
          </>}
        </section>
      </>}
    </>}
  </div>;
}
