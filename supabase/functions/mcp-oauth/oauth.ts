// Servidor de autorización (OAuth 2.1 con PKCE) para los conectores de IceGloo.
export const BASE = "https://uwqmmnlxapcxejtnnhzs.supabase.co/functions/v1/mcp-oauth";
export const RESOURCE = "https://ptwlwzbhjwdrreeyiisu.supabase.co/functions/v1/icegloo";
export const SITE = "https://luisjadiel446-pk.github.io";
export const CONSENT = SITE + "/icegGoo/oauth.html";
const TOKEN_SECONDS = 30 * 24 * 3600;

// La terminal de IceGloo es siempre este cliente. Su código solo vuelve al propio equipo de quien la abre.
export const TERMINAL = { id: "1ce61000-0000-4000-8000-000000000001", name: "IceGloo terminal" };
const PER_ORIGIN = 60, PER_HOUR = 600; // registros de apps por hora

export type Client = { id: string; name: string; redirect_uris: string[]; official?: boolean };
export type Request_ = { id: string; client_id: string; redirect_uri: string; state: string | null; code_challenge: string; expires_at: string; user_id: string | null; can_write: boolean; can_publish: boolean };
export type Store = {
  /** Registros en la última hora: desde ese origen y en total. */
  recentClients(origin: string): Promise<{ mine: number; all: number }>;
  addClient(name: string, redirect_uris: string[], origin: string): Promise<Client>;
  getClient(id: string): Promise<Client | null>;
  addRequest(row: { client_id: string; redirect_uri: string; state: string | null; code_challenge: string; expires_at: string }): Promise<string>;
  getRequest(id: string): Promise<Request_ | null>;
  /** Solo si la solicitud sigue sin aprobar y sin caducar. */
  approve(id: string, row: { user_id: string; code_hash: string; can_write: boolean; can_publish: boolean; expires_at: string }): Promise<boolean>;
  deny(id: string): Promise<void>;
  /** Borra y devuelve la solicitud: cada código sirve una sola vez. */
  takeCode(code_hash: string): Promise<Request_ | null>;
  addToken(row: { user_id: string; token_hash: string; client_id: string; client_name: string; can_write: boolean; can_publish: boolean; expires_at: string }): Promise<void>;
  userOf(jwt: string): Promise<string | null>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];

export function validRedirect(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 500) return false;
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return LOOPBACK.includes(url.hostname);
  // Esquemas propios de apps de escritorio (cursor:, vscode:...).
  return !["javascript:", "data:", "file:", "vbscript:", "blob:", "about:", "ws:", "wss:", "ftp:", "intent:", "content:", "view-source:", "filesystem:", "icegloo:"].includes(url.protocol);
}

// Lo que se lee en la pantalla de permiso: sin caracteres invisibles ni que den la vuelta al texto.
export const cleanName = (value: unknown) => (typeof value === "string" ? value : "").normalize("NFKC").replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim().slice(0, 80) || "App sin nombre";
// «IceGloo» al principio está reservado, también con letras parecidas. «Claude Code (icegloo)» sí vale: es como se llaman las IA al conectarse.
const LOOKALIKE: Record<string, string> = { "1": "l", "0": "o", "ι": "i", "і": "i", "ӏ": "l", "с": "c", "ϲ": "c", "е": "e", "ε": "e", "ԍ": "g", "ɡ": "g", "ο": "o", "о": "o", "|": "l" };
export const reserved = (name: string) => /^[il]cegloo/.test([...name.normalize("NFKD").toLowerCase()].map((char) => LOOKALIKE[char] ?? char).join("").replace(/[^a-z]/g, "").replace(/^(the|la|el|app|oficial|official)+/, "").replace(/g[li][o]{2}/, "gloo"));
const isTerminal = (name: string, uris: string[]) => name === TERMINAL.name && uris.every((uri) => /^http:\/\/127\.0\.0\.1:\d{1,5}\/callback$/.test(uri));

// En localhost el puerto cambia en cada arranque de la app (RFC 8252).
function matches(registered: string, asked: string) {
  if (registered === asked) return true;
  if (!validRedirect(asked)) return false;
  const a = new URL(registered), b = new URL(asked);
  if (a.protocol !== "http:" || !LOOPBACK.includes(a.hostname)) return false;
  a.port = b.port = "";
  return a.href === b.href;
}

const bytes = async (value: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
const hex = (data: Uint8Array) => [...data].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const sha256 = async (value: string) => hex(await bytes(value));
const challengeOf = async (verifier: string) => btoa(String.fromCharCode(...await bytes(verifier))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const later = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

function back(redirect: string, params: Record<string, string | null>) {
  const url = new URL(redirect);
  for (const [key, value] of Object.entries(params)) if (value !== null) url.searchParams.set(key, value);
  return url.toString();
}

const METADATA = {
  issuer: BASE,
  authorization_endpoint: BASE + "/authorize",
  token_endpoint: BASE + "/token",
  registration_endpoint: BASE + "/register",
  response_types_supported: ["code"],
  grant_types_supported: ["authorization_code"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  authorization_response_iss_parameter_supported: true,
  subject_types_supported: ["public"],
};

export async function handle(req: Request, store: Store): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.slice(url.pathname.indexOf("/mcp-oauth") + "/mcp-oauth".length);
  // La página de permiso solo puede llamarse desde la web de IceGloo.
  const consent = path === "/request" || path === "/approve";
  const cors = {
    "Access-Control-Allow-Origin": consent ? SITE : "*",
    "Access-Control-Allow-Headers": "authorization, content-type, mcp-protocol-version",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
  };
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  const fail = (error: string, error_description: string, status = 400) => json({ error, error_description }, status);
  const redirect = (location: string) => new Response(null, { status: 302, headers: { ...cors, Location: location } });
  const body = async () => {
    const raw = await req.text();
    if (raw.length > 10_000) throw new Error("demasiado grande");
    return (req.headers.get("content-type") ?? "").includes("json") ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  };

  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  if (req.method === "GET" && /^\/\.well-known\/(openid-configuration|oauth-authorization-server)$/.test(path)) return json(METADATA);

  if (req.method === "POST" && path === "/register") {
    let input: any;
    try { input = await body(); } catch { return fail("invalid_client_metadata", "JSON no válido"); }
    const uris = input?.redirect_uris;
    if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(validRedirect)) return fail("invalid_redirect_uri", "redirect_uris no válidas");
    const name = cleanName(input.client_name);
    const registered = (client: Client) => json({ client_id: client.id, client_name: client.name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] }, 201);
    if (isTerminal(name, uris)) return registered({ ...TERMINAL, redirect_uris: uris });
    if (reserved(name)) return fail("invalid_client_metadata", "Ese nombre está reservado para IceGloo.");
    // Supabase añade la dirección de quien llama. Se guarda su huella y solo una hora.
    const origin = await sha256("origen:" + (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim());
    const recent = await store.recentClients(origin);
    if (recent.mine >= PER_ORIGIN || recent.all >= PER_HOUR) return fail("temporarily_unavailable", "Demasiados registros. Prueba más tarde.", 429);
    return registered(await store.addClient(name, uris, origin));
  }

  if (req.method === "GET" && path === "/authorize") {
    const q = url.searchParams;
    const id = q.get("client_id") ?? "";
    const client = UUID.test(id) ? await store.getClient(id) : null;
    const target = q.get("redirect_uri") ?? "";
    // Sin app y dirección de vuelta verificadas no se redirige a ningún sitio.
    if (!client || !client.redirect_uris.some((uri) => matches(uri, target))) return fail("invalid_request", "App o dirección de retorno desconocida");
    const state = q.get("state");
    const refuse = (error: string) => redirect(back(target, { error, state, iss: BASE }));
    if (q.get("response_type") !== "code") return refuse("unsupported_response_type");
    const challenge = q.get("code_challenge") ?? "";
    if (q.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return refuse("invalid_request");
    const resource = q.get("resource");
    if (resource && resource.replace(/\/$/, "") !== RESOURCE) return refuse("invalid_target");
    if ((state?.length ?? 0) > 1000) return refuse("invalid_request");
    const request = await store.addRequest({ client_id: client.id, redirect_uri: target, state, code_challenge: challenge, expires_at: later(15 * 60) });
    return redirect(CONSENT + "?request=" + request);
  }

  if (consent) {
    const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    const user = jwt ? await store.userOf(jwt) : null;
    if (!user) return fail("login_required", "Inicia sesión en IceGloo", 401);
    let input: any = {};
    if (req.method === "POST") { try { input = await body(); } catch { return fail("invalid_request", "JSON no válido"); } }
    const id = String((req.method === "GET" ? url.searchParams.get("id") : input.request) ?? "");
    const request = UUID.test(id) ? await store.getRequest(id) : null;
    if (!request || request.user_id || Date.parse(request.expires_at) < Date.now()) return fail("invalid_request", "La solicitud caducó. Vuelve a conectar desde tu IA.", 404);
    const client = await store.getClient(request.client_id);
    if (!client) return fail("invalid_request", "App desconocida", 404);
    const target = new URL(request.redirect_uri);
    if (req.method === "GET" && path === "/request") return json({ app: client.name, returns_to: target.host || target.protocol, terminal: client.official === true });
    if (req.method === "POST" && path === "/approve") {
      if (input.allow !== true) {
        await store.deny(request.id);
        return json({ redirect: back(request.redirect_uri, { error: "access_denied", state: request.state, iss: BASE }) });
      }
      const code = random();
      const saved = await store.approve(request.id, { user_id: user, code_hash: await sha256(code), can_write: input.can_write === true, can_publish: input.can_publish === true, expires_at: later(5 * 60) });
      if (!saved) return fail("invalid_request", "La solicitud ya se usó.", 409);
      return json({ redirect: back(request.redirect_uri, { code, state: request.state, iss: BASE }) });
    }
  }

  if (req.method === "POST" && path === "/token") {
    let input: any;
    try { input = await body(); } catch { return fail("invalid_request", "Cuerpo no válido"); }
    if (input.grant_type !== "authorization_code") return fail("unsupported_grant_type", "Solo authorization_code");
    const verifier = String(input.code_verifier ?? "");
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !input.code) return fail("invalid_request", "Falta code o code_verifier");
    const grant = await store.takeCode(await sha256(String(input.code)));
    if (!grant?.user_id || Date.parse(grant.expires_at) < Date.now() || grant.client_id !== input.client_id
      || grant.redirect_uri !== input.redirect_uri || grant.code_challenge !== await challengeOf(verifier)) return fail("invalid_grant", "Código no válido o caducado");
    const client = await store.getClient(grant.client_id);
    if (!client) return fail("invalid_grant", "App desconocida");
    const token = random();
    await store.addToken({ user_id: grant.user_id, token_hash: await sha256(token), client_id: client.id, client_name: client.name, can_write: grant.can_write, can_publish: grant.can_publish, expires_at: later(TOKEN_SECONDS) });
    return json({ access_token: token, token_type: "Bearer", expires_in: TOKEN_SECONDS });
  }

  return fail("not_found", "No existe", 404);
}
