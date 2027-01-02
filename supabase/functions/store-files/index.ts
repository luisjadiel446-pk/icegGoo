import { createClient } from "npm:@supabase/supabase-js@2";
import { location, prepare, Refused } from "./files.ts";
import { r2FromEnv } from "./r2.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const db = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const env = { r2: r2FromEnv((name) => Deno.env.get(name)), fetch, supabase: url };

Deno.serve(async (req) => {
  try {
    const here = new URL(req.url);
    // Lo publicado es público, como siempre: GET /store-files/<ruta>?download=<nombre>
    if (req.method === "GET" || req.method === "HEAD") {
      const path = decodeURIComponent(here.pathname.replace(/^.*?\/store-files\//, ""));
      return new Response(null, { status: 302, headers: { Location: await location(db, env, path, here.searchParams.get("download")), "Cache-Control": "no-store" } });
    }
    if (req.method !== "POST") return Response.json({ error: "Método no permitido." }, { status: 405 });
    const raw = await req.text();
    if (raw.length > 2000) return Response.json({ error: "Petición demasiado grande." }, { status: 413 });
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const { data } = jwt ? await db.auth.getUser(jwt) : { data: null };
    if (!data?.user) return Response.json({ error: "Inicia sesión." }, { status: 401 });
    const body = JSON.parse(raw);
    return Response.json({ result: await prepare(db, env, data.user.id, body.kind, body.size) });
  } catch (error) {
    if (error instanceof Refused) return Response.json({ error: error.message }, { status: error.status });
    console.error(error);
    return Response.json({ error: "No se pudo completar." }, { status: 500 });
  }
});
