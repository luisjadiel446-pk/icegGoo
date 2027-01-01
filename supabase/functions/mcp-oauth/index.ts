import { createClient } from "npm:@supabase/supabase-js@2";
import { handle, type Store } from "./oauth.ts";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

function must<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}
const now = () => new Date().toISOString();

const store: Store = {
  async recentClients(origin) {
    const hour = new Date(Date.now() - 3_600_000).toISOString();
    must(await db.from("mcp_clients").update({ origin: null }).lt("created_at", hour).not("origin", "is", null));
    const rows = must(await db.from("mcp_clients").select("origin").gt("created_at", hour).limit(1000))!;
    return { mine: rows.filter((row) => row.origin === origin).length, all: rows.length };
  },
  async addClient(name, redirect_uris, origin) { return must(await db.from("mcp_clients").insert({ name, redirect_uris, origin }).select("id, name, redirect_uris").single())!; },
  async getClient(id) { return must(await db.from("mcp_clients").select("id, name, redirect_uris, official").eq("id", id).maybeSingle()); },
  async addRequest(row) {
    must(await db.from("mcp_requests").delete().lt("expires_at", now()));
    return must(await db.from("mcp_requests").insert(row).select("id").single())!.id;
  },
  async getRequest(id) { return must(await db.from("mcp_requests").select("*").eq("id", id).maybeSingle()); },
  async approve(id, row) { return must(await db.from("mcp_requests").update(row).eq("id", id).is("user_id", null).gt("expires_at", now()).select("id"))!.length === 1; },
  async deny(id) { must(await db.from("mcp_requests").delete().eq("id", id).is("user_id", null)); },
  async takeCode(code_hash) { return must(await db.from("mcp_requests").delete().eq("code_hash", code_hash).select("*").maybeSingle()); },
  async addToken(row) { must(await db.from("mcp_tokens").insert(row)); },
  async userOf(jwt) { const { data, error } = await db.auth.getUser(jwt); return error ? null : data.user?.id ?? null; },
};

Deno.serve(async (req) => {
  try {
    return await handle(req, store);
  } catch (error) {
    console.error(error);
    return Response.json({ error: "server_error" }, { status: 500 });
  }
});
