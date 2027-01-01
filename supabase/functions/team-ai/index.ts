import { createClient } from "npm:@supabase/supabase-js@2";
import { focusOf, Refused } from "../mcp-bridge/bridge.ts";
import { keyOf, listModels, PROVIDERS, seal, wake } from "./agents.ts";

const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(Deno.env.get("SUPABASE_URL")!, secret, { auth: { persistSession: false } });
const ORIGINS = ["https://luisjadiel446-pk.github.io", "https://localhost"];

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function must<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}
const background = (user: string) => (globalThis as any).EdgeRuntime.waitUntil(wake(db, fetch, secret, user).catch(console.error));

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const cors = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  try {
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);
    const raw = await req.text();
    if (raw.length > 5_000) return json({ error: "Petición demasiado grande." }, 413);
    const body = JSON.parse(raw);

    // Aviso interno desde el puente MCP.
    const internal = req.headers.get("x-internal");
    if (internal) {
      if (internal !== await sha256("wake:" + secret)) return json({ error: "No permitido." }, 401);
      background(String(body.user_id));
      return json({ ok: true });
    }

    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const { data, error } = jwt ? await db.auth.getUser(jwt) : { data: null, error: true };
    const user = data?.user?.id;
    if (error || !user) return json({ error: "Inicia sesión en IceGloo." }, 401);

    if (body.action === "wake") { background(user); return json({ ok: true }); }
    const provider = String(body.provider ?? "");
    const key = String(body.key ?? "").trim();
    if (body.action === "models" || body.action === "add") {
      if (!Object.hasOwn(PROVIDERS, provider)) return json({ error: "Proveedor no válido." }, 422);
      if (key.length < 10 || key.length > 400 || /\s/.test(key)) return json({ error: "Clave no válida." }, 422);
    }
    if (body.action === "models") return json({ models: await listModels(fetch, provider, key) });
    if (body.action === "add") {
      const name = String(body.name ?? "").trim().slice(0, 40);
      const model = String(body.model ?? "").trim();
      if (!name || name === "Tú" || !model || model.length > 120) return json({ error: "Falta el nombre o el modelo." }, 422);
      const count = await db.from("team_agents").select("client_id", { count: "exact", head: true }).eq("user_id", user);
      if (count.error) throw count.error;
      if ((count.count ?? 0) >= 5) return json({ error: "Máximo 5 IA por API." }, 422);
      if (!(await listModels(fetch, provider, key)).includes(model)) return json({ error: "Ese modelo no está disponible con esa clave." }, 422);
      const id = must(await db.from("mcp_clients").insert({ name, redirect_uris: [] }).select("id").single())!.id;
      try {
        const last = must(await db.from("team_messages").select("id").eq("user_id", user).order("id", { ascending: false }).limit(1))!;
        must(await db.from("team_agents").insert({ client_id: id, user_id: user, provider, model, key_cipher: await seal(await keyOf(db), key), can_write: body.can_write === true, last_seen: last[0]?.id ?? 0 }));
        const project_id = await focusOf(db, user);
        if (project_id) must(await db.from("team_members").insert({ user_id: user, project_id, client_id: id, alias: name }));
      } catch (error) {
        await db.from("mcp_clients").delete().eq("id", id);
        throw error;
      }
      return json({ client_id: id });
    }
    if (body.action === "delete") {
      const found = must(await db.from("team_agents").select("client_id").eq("client_id", String(body.client_id)).eq("user_id", user))!;
      if (!found.length) return json({ error: "No existe." }, 404);
      must(await db.from("mcp_clients").delete().eq("id", found[0].client_id));
      return json({ ok: true });
    }
    return json({ error: "Acción desconocida." }, 400);
  } catch (error) {
    if (error instanceof Refused) return json({ error: error.message }, 422);
    console.error(error);
    return json({ error: "No se pudo completar." }, 500);
  }
});
