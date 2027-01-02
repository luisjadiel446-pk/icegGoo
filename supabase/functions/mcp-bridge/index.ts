import { createClient } from "npm:@supabase/supabase-js@2";
import { isTerminal, Refused, run } from "./bridge.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

// No gastan créditos: mantener la terminal abierta, entregar lo que ya se pagó al pedirlo y mirar si está conectada.
const FREE = new Set(["terminal_poll", "terminal_finish", "terminal_status"]);

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function wake(user_id: string) {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  await fetch(Deno.env.get("SUPABASE_URL")! + "/functions/v1/team-ai", {
    method: "POST", headers: { "Content-Type": "application/json", "x-internal": await sha256("wake:" + key) },
    body: JSON.stringify({ action: "wake", user_id }),
  }).catch(console.error);
}

// Sin CORS: solo lo llama el servidor MCP, nunca un navegador.
Deno.serve(async (req) => {
  try {
    if (req.method !== "POST") return Response.json({ error: "Método no permitido." }, { status: 405 });
    const token = req.headers.get("x-mcp-token") ?? "";
    if (!/^[0-9a-f]{64}$/.test(token)) return Response.json({ error: "Inicia sesión de nuevo." }, { status: 401 });
    const found = await db.rpc("mcp_use_token", { p_hash: await sha256(token) });
    if (found.error) throw found.error;
    const grant = found.data?.[0];
    if (!grant) return Response.json({ error: "Acceso caducado o revocado. Inicia sesión de nuevo." }, { status: 401 });
    // «icegloo servir» hace varias llamadas por comando; una IA, una.
    if (grant.calls > 60 && (grant.calls > 400 || !await isTerminal(db, grant.client_id))) return Response.json({ error: "Demasiadas llamadas. Espera un minuto." }, { status: 429 });
    const body = await req.text();
    if (body.length > 1_200_000) return Response.json({ error: "Petición demasiado grande." }, { status: 413 });
    const { tool, args } = JSON.parse(body);
    if (tool === "permissions") return Response.json({ result: { can_write: grant.can_write, can_publish: grant.can_publish, is_terminal: await isTerminal(db, grant.client_id) } });
    if (!FREE.has(tool)) {
      const spent = await db.rpc("credits_ai", { p_user: grant.user_id });
      const why = /ICE: (.*)/.exec(spent.error?.message ?? "");
      if (why) throw new Refused(why[1]);
      if (spent.error) throw spent.error;
    }
    const result: any = await run(db, grant, String(tool), args ?? {});
    // Un mensaje nuevo puede tocar responder a una IA conectada por API.
    if (tool === "send_message" || result?.agent === true) (globalThis as any).EdgeRuntime?.waitUntil(wake(grant.user_id));
    return Response.json({ result });
  } catch (error) {
    if (error instanceof Refused) return Response.json({ error: error.message }, { status: 422 });
    console.error(error);
    return Response.json({ error: "No se pudo completar (revisa que el proyecto no pase de 2 MB)." }, { status: 500 });
  }
});
