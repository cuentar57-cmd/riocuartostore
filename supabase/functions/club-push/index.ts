import webpush from "npm:web-push@3.6.7";

const SITE = "https://iphoneclubriocuarto.com";
const origins = new Set([SITE, "https://www.iphoneclubriocuarto.com"]);
const project = Deno.env.get("SUPABASE_URL")!;
const secret = (() => {
  try { return JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); }
  catch { return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); }
})();
const MAX_TARGETS = 200;
const destinations = new Set(["/", "/#sellados", "/#seminuevos", "/#accesorios"]);
const maxLength = 8000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const b64 = /^[A-Za-z0-9_-]+$/;
const q = encodeURIComponent;
class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
async function db(path: string, method = "GET", body?: unknown, prefer?: string) {
  if (!project || !secret) throw new HttpError(503, "El servicio todavía no está configurado.");
  const headers: Record<string,string> = { apikey: secret, "Content-Type":"application/json" };
  if (!secret.startsWith("sb_secret_")) headers.Authorization = "Bearer " + secret;
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(project + "/rest/v1/" + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new HttpError(res.status === 409 ? 409 : 503, res.status === 409 ? "Operación duplicada o límite de envío alcanzado." : "No se pudo acceder a las notificaciones.");
  return { data, range:res.headers.get("content-range") };
}
async function admin(req: Request) {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new HttpError(401,"Iniciá sesión en el panel.");
  const res = await fetch(project + "/auth/v1/user", { headers:{apikey:req.headers.get("apikey") || "", Authorization:authorization}, signal:AbortSignal.timeout(10000) });
  if (!res.ok) throw new HttpError(401,"Sesión vencida. Ingresá nuevamente.");
  const user = await res.json();
  if (!uuid.test(user.id || "")) throw new HttpError(401,"Sesión inválida.");
  const {data} = await db("catalog_admins?select=role&user_id=eq." + q(user.id));
  if (!Array.isArray(data) || !data.some(row => ["owner","editor"].includes(row.role))) throw new HttpError(403,"No tenés permiso de administrador.");
  return user.id as string;
}
async function config(init = false) {
  let {data} = await db("club_push_config?id=eq.true&select=public_key,private_key");
  if (!data?.length && init) {
    const keys = webpush.generateVAPIDKeys();
    await db("club_push_config?on_conflict=id", "POST", {id:true, public_key:keys.publicKey, private_key:keys.privateKey}, "resolution=ignore-duplicates,return=minimal");
    ({data} = await db("club_push_config?id=eq.true&select=public_key,private_key"));
  }
  return data?.[0] || null;
}
function validateEndpoint(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new HttpError(400,"Dispositivo inválido.");
  let u: URL;
  try { u = new URL(value); } catch { throw new HttpError(400,"Dispositivo inválido."); }
  const h = u.hostname;
  const allowed = ["fcm.googleapis.com","android.googleapis.com","updates.push.services.mozilla.com","web.push.apple.com"].includes(h) ||
    h.endsWith(".push.apple.com") || h.endsWith(".notify.windows.com") || h.endsWith(".push.services.mozilla.com");
  if (u.protocol !== "https:" || u.port || u.username || u.password || u.hash || !allowed || u.pathname === "/") throw new HttpError(400,"Servicio de notificaciones no compatible.");
  return u.href;
}
async function hashToken(value: unknown) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw new HttpError(400,"Identificador de dispositivo inválido.");
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function subscription(input: any) {
  const endpoint = validateEndpoint(input?.subscription?.endpoint);
  const p256dh = input?.subscription?.keys?.p256dh;
  const auth = input?.subscription?.keys?.auth;
  if (typeof p256dh !== "string" || p256dh.length !== 87 || !b64.test(p256dh) || typeof auth !== "string" || auth.length !== 22 || !b64.test(auth)) throw new HttpError(400,"Claves del dispositivo inválidas.");
  const token_hash = await hashToken(input.token);
  return {endpoint,p256dh,auth,token_hash};
}
async function count() {
  const {range} = await db("club_push_subscriptions?select=endpoint&limit=1","GET",undefined,"count=exact");
  const n = Number(range?.split("/")[1]);
  if (!Number.isSafeInteger(n) || n < 0) throw new HttpError(503,"No se pudo contar los dispositivos.");
  return n;
}
async function status() {
  const c = await config();
  return {ready:!!c, publicKey:c?.public_key || null};
}
async function send(input: any, adminId: string) {
  if (!uuid.test(input.id || "") || !["all","test"].includes(input.audience)) throw new HttpError(400,"Envío inválido.");
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const destination = input.destination;
  if (!title || title.length > 70 || !body || body.length > 240 || !destinations.has(destination)) throw new HttpError(400,"Completá el título, mensaje y destino permitido.");
  const old = (await db("club_push_campaigns?id=eq."+q(input.id)+"&admin_id=eq."+q(adminId)+"&select=status,targets,accepted,failed,expired")).data?.[0];
  if (old) return old;
  const c = await config();
  if (!c) throw new HttpError(503,"Activá el servicio desde el panel.");
  let rows;
  if (input.audience === "test") {
    const endpoint=validateEndpoint(input.endpoint);
    const token_hash=await hashToken(input.token);
    rows=(await db("club_push_subscriptions?select=endpoint,p256dh,auth&endpoint=eq."+q(endpoint)+"&token_hash=eq."+token_hash)).data;
    if (!rows?.length) throw new HttpError(400,"Activá las notificaciones en la tienda desde este dispositivo primero.");
  } else {
    if (await count() > MAX_TARGETS) throw new HttpError(409,"Hay más de "+MAX_TARGETS+" dispositivos. Se requiere ampliar el procesamiento por lotes antes del envío.");
    rows=(await db("club_push_subscriptions?select=endpoint,p256dh,auth&order=created_at.asc&limit="+(MAX_TARGETS+1))).data;
    if (!rows?.length) throw new HttpError(400,"Todavía no hay dispositivos suscritos.");
    if (rows.length>MAX_TARGETS) throw new HttpError(409,"Se superó el límite de dispositivos por campaña.");
  }
  await db("club_push_campaigns","POST",{id:input.id,admin_id:adminId,audience:input.audience,title,body,destination,slot:Math.floor(Date.now()/300000),targets:rows.length},"return=minimal");
  let accepted=0, failed=0, expired=0;
  const payload=JSON.stringify({title,body,url:destination});
  for (let i=0; i<rows.length; i+=16) {
    await Promise.all(rows.slice(i,i+16).map(async (row:any) => {
      try {
        const endpoint = validateEndpoint(row.endpoint);
        const details = webpush.generateRequestDetails({endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},payload,{TTL:86400,vapidDetails:{subject:SITE,publicKey:c.public_key,privateKey:c.private_key}});
        const response=await fetch(details.endpoint,{method:"POST",headers:details.headers as HeadersInit,body:details.body ? new Uint8Array(details.body) : undefined,redirect:"error",signal:AbortSignal.timeout(6000)});
        response.body?.cancel().catch(()=>{});
        if(response.ok){ accepted++; return; }
        if(response.status===404 || response.status===410){
          expired++;
          try { await db("club_push_subscriptions?endpoint=eq."+q(row.endpoint)+"&p256dh=eq."+q(row.p256dh),"DELETE"); } catch { /* retry cleanup next campaign */ }
          return;
        }
        failed++;
      } catch { failed++; }
    }));
    await db("club_push_campaigns?id=eq."+q(input.id),"PATCH",{accepted,failed,expired},"return=minimal");
  }
  await db("club_push_campaigns?id=eq."+q(input.id),"PATCH",{status:"finished",accepted,failed,expired},"return=minimal");
  return {status:"finished",targets:rows.length,accepted,failed,expired};
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("Origin");
  const cors = {"Access-Control-Allow-Origin":origin && origins.has(origin) ? origin : SITE,"Vary":"Origin","Access-Control-Allow-Headers":"apikey, authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Cache-Control":"no-store","Content-Type":"application/json"};
  const reply = (data:unknown, code=200) => new Response(JSON.stringify(data),{status:code,headers:cors});
  if (origin && !origins.has(origin)) return reply({error:"Origen no permitido."},403);
  if (req.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  if (req.method!=="POST") return reply({error:"Método no permitido."},405);
  try {
    if (Number(req.headers.get("content-length")||0)>maxLength) throw new HttpError(413,"Solicitud demasiado grande.");
    const raw=await req.text();
    if(raw.length>maxLength) throw new HttpError(413,"Solicitud demasiado grande.");
    let input; try { input=JSON.parse(raw); } catch {throw new HttpError(400,"Solicitud inválida.");}
    if (!input || typeof input!=="object") throw new HttpError(400,"Solicitud inválida.");
    const action=input.action;
    if (action==="status") return reply(await status());
    if (action==="subscribe") {
      if (!(await config())) throw new HttpError(503,"Las notificaciones todavía no están activadas.");
      const sub=await subscription(input);
      const existing=(await db("club_push_subscriptions?endpoint=eq."+q(sub.endpoint)+"&select=token_hash")).data?.[0];
      if(existing){
        if(existing.token_hash!==sub.token_hash) throw new HttpError(409,"El dispositivo ya está registrado. Desactivá y volvé a activar.");
        await db("club_push_subscriptions?endpoint=eq."+q(sub.endpoint)+"&token_hash=eq."+sub.token_hash,"PATCH",{p256dh:sub.p256dh,auth:sub.auth},"return=minimal");
      }else{
        if(await count()>=10000) throw new HttpError(503,"Límite de almacenamiento alcanzado.");
        await db("club_push_subscriptions","POST",sub,"return=minimal");
      }
      return reply({ok:true});
    }
    if (action==="unsubscribe") {
      const endpoint=validateEndpoint(input.endpoint);
      const token_hash=await hashToken(input.token);
      await db("club_push_subscriptions?endpoint=eq."+q(endpoint)+"&token_hash=eq."+token_hash,"DELETE");
      return reply({ok:true});
    }
    const adminId=await admin(req);
    if (action==="initialize") {await config(true);return reply({ready:true});}
    if (action==="dashboard") {
      const c=await config();
      const history=(await db("club_push_campaigns?select=id,audience,title,body,destination,status,targets,accepted,failed,expired,created_at&order=created_at.desc&limit=25")).data;
      return reply({ready:!!c,count:await count(),history,maxTargets:MAX_TARGETS});
    }
    if (action==="send") return reply(await send(input,adminId));
    return reply({error:"Acción inválida."},400);
  } catch (error) {
    if(error instanceof HttpError) return reply({error:error.message},error.status);
    console.error("club-push: unexpected error",error instanceof Error ? error.name : "unknown");
    return reply({error:"No se pudo completar la operación. Revisá el historial antes de reintentar."},503);
  }
});
