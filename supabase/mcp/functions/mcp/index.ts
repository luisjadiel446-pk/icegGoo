import { createClient } from "npm:@supabase/supabase-js@2";
import { checkUrl, inspect, McpError, pinned, privateAddress } from "./client.ts";

// Los usuarios inician sesión en el proyecto IceGloo; su token se valida allí.
const AUTH_URL = "https://uwqmmnlxapcxejtnnhzs.supabase.co/auth/v1/user";
const AUTH_KEY = "sb_publishable_4kSjmVRyLvesfJo_gkLVtQ_Dy0dbG72";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

async function userId(req: Request): Promise<string | null> {
  const authorization = req.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const response = await fetch(AUTH_URL, { headers: { authorization, apikey: AUTH_KEY } });
  return response.ok ? (await response.json()).id ?? null : null;
}

async function probe(value: unknown) {
  const url = checkUrl(value);
  let address = url.hostname.replace(/^\[|\]$/g, "");
  // El nombre no puede apuntar a la red interna, y se usa la misma dirección que se ha comprobado.
  if (!address.includes(":") && !/^[\d.]+$/.test(address)) {
    const found = await Promise.allSettled([Deno.resolveDns(url.hostname, "A"), Deno.resolveDns(url.hostname, "AAAA")]);
    const addresses = found.flatMap((result) => result.status === "fulfilled" ? result.value : []);
    if (!addresses.length) throw new McpError("No se encontró ese dominio.");
    if (addresses.some(privateAddress)) throw new McpError("No se permiten direcciones locales ni privadas.");
    address = addresses[0];
  }
  return { url: url.href, ...(await inspect(url, pinned(address) as typeof fetch)) };
}

const must = <T>(result: { data: T; error: unknown }): T => {
  if (result.error) throw result.error;
  return result.data;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return reply({ error: "Método no permitido." }, 405);
  try {
    const user = await userId(req);
    if (!user) return reply({ error: "Inicia sesión de nuevo." }, 401);
    const text = await req.text();
    if (text.length > 20_000) return reply({ error: "Petición demasiado grande." }, 413);
    const body = JSON.parse(text);

    switch (body.action) {
      case "test":
        return reply(await probe(body.url));
      case "save": {
        const name = String(body.name ?? "").trim().slice(0, 60);
        if (!name) throw new McpError("Escribe un nombre para la conexión.");
        const { count } = await db.from("mcp_connections").select("id", { count: "exact", head: true }).eq("user_id", user);
        if ((count ?? 0) >= 20) throw new McpError("Llegaste al máximo de 20 conexiones.");
        // Se vuelve a probar aquí: no se confía en el resultado del navegador.
        const row = { user_id: user, name, ...(await probe(body.url)), tested_at: new Date().toISOString() };
        return reply(must(await db.from("mcp_connections").upsert(row, { onConflict: "user_id,url" }).select().single()));
      }
      case "list":
        return reply(must(await db.from("mcp_connections").select("*").eq("user_id", user).order("tested_at", { ascending: false })));
      case "delete":
        must(await db.from("mcp_connections").delete().eq("user_id", user).eq("id", String(body.id)));
        return reply({ ok: true });
      case "messages": {
        const rows = must(await db.from("chat_messages").select("id, role, content, created_at").eq("user_id", user).order("id", { ascending: false }).limit(100));
        return reply((rows ?? []).reverse());
      }
      case "send": {
        const content = String(body.content ?? "").trim();
        if (!content || content.length > 4000) throw new McpError("El mensaje debe tener entre 1 y 4000 caracteres.");
        return reply(must(await db.from("chat_messages").insert({ user_id: user, content }).select("id, role, content, created_at").single()));
      }
      default:
        return reply({ error: "Acción desconocida." }, 400);
    }
  } catch (error) {
    if (error instanceof McpError) return reply({ error: error.message }, 422);
    console.error(error);
    return reply({ error: "Algo falló en el servidor. Inténtalo de nuevo." }, 500);
  }
});
