// Conexión de las IA: nombres reservados, direcciones fijadas y claves cifradas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, connect } from "node:net";
import { handle, reserved, cleanName, TERMINAL, validRedirect } from "../supabase/functions/mcp-oauth/oauth.ts";
import { isTerminal } from "../supabase/functions/mcp-bridge/bridge.ts";
import { handle as mcp } from "../supabase/mcp/functions/icegloo/server.ts";
import { open, seal, wake } from "../supabase/functions/team-ai/agents.ts";
import { checkUrl, inspect, pinned, privateAddress } from "../supabase/mcp/functions/mcp/client.ts";

const registrar = async (client_name, redirect_uris, recent = { mine: 0, all: 0 }) => {
  const hechos = [];
  const store = { recentClients: async () => recent, addClient: async (name, uris, origin) => { hechos.push({ name, origin }); return { id: "nuevo", name, redirect_uris: uris }; } };
  const r = await handle(new Request("https://x/functions/v1/mcp-oauth/register", { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9, 10.0.0.1" }, body: JSON.stringify({ client_name, redirect_uris }) }), store);
  return { estado: r.status, datos: await r.json(), hechos };
};

test("la terminal recibe siempre el mismo cliente y nadie más usa su nombre", async () => {
  const bien = await registrar("IceGloo terminal", ["http://127.0.0.1:5123/callback"]);
  assert.equal(bien.datos.client_id, TERMINAL.id); assert.deepEqual(bien.datos.redirect_uris, ["http://127.0.0.1:5123/callback"]); assert.equal(bien.hechos.length, 0);
  for (const [nombre, vuelta] of [["IceGloo terminal", "https://malo.test/cb"], ["IceGloo terminal", "http://127.0.0.1:5123/otra"], ["IceGloo", "https://malo.test/cb"], ["Ісе Gloo Terminal", "https://malo.test/cb"], ["I\u200bceGloo", "https://malo.test/cb"], ["1ceGl00 oficial", "https://malo.test/cb"]]) {
    const mal = await registrar(nombre, [vuelta]); assert.equal(mal.estado, 400, nombre); assert.equal(mal.hechos.length, 0);
  }
  for (const nombre of ["Claude Code (icegloo)", "Claude", "ChatGPT", "Cursor"]) assert.equal((await registrar(nombre, ["https://claude.ai/cb"])).estado, 201, nombre);
  assert.ok(reserved("The IceGloo app")); assert.ok(!reserved("Mi asistente de IceGloo"));
});
test("los registros se limitan por origen y se guarda solo su huella", async () => {
  assert.equal((await registrar("Claude", ["https://claude.ai/cb"], { mine: 60, all: 60 })).estado, 429);
  const { hechos } = await registrar("Claude", ["https://claude.ai/cb"], { mine: 59, all: 400 });
  assert.match(hechos[0].origin, /^[0-9a-f]{64}$/);
});
test("nombres y direcciones de vuelta peligrosos", () => {
  assert.equal(cleanName("Clau\u202ede\u0000 \n IA"), "Claude IA"); assert.equal(cleanName(null), "App sin nombre");
  for (const mala of ["javascript:alert(1)", "intent://x#Intent;end", "data:text/html,x", "http://malo.test/cb", "https://a:b@malo.test/"]) assert.ok(!validRedirect(mala), mala);
  for (const buena of ["https://claude.ai/api/mcp/auth_callback", "http://localhost:3000/cb", "cursor://anysphere.cursor/cb"]) assert.ok(validRedirect(buena), buena);
});
test("la terminal se reconoce por la marca del servidor, no por el nombre", async () => {
  const db = (fila) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: fila, error: null }) }) }) }) });
  assert.equal(await isTerminal(db({ name: "IceGloo terminal", redirect_uris: ["http://127.0.0.1:1/callback"], official: false }), "x"), false);
  assert.equal(await isTerminal(db({ official: true }), "x"), true); assert.equal(await isTerminal(db(null), "x"), false); assert.equal(await isTerminal(db(null)), false);
});
test("las claves de las IA: lo nuevo y lo cifrado antes", async () => {
  const nuevo = await seal("a", "clave-secreta"); assert.match(nuevo, /^v2\./);
  assert.equal(await open("a", nuevo), "clave-secreta"); assert.equal(await open("a", nuevo.slice(3)), "clave-secreta");
  await assert.rejects(open("b", nuevo));
});

test("una IA por API: pasa su clave a la nueva, aguanta una herramienta rota y explica una clave ilegible", async () => {
  for (const [vieja, espera] of [["servidor", "hecho"], ["otra", /clave guardada/]]) {
    const agente = { client_id: "ia", user_id: "u", provider: "gemini", model: "m", can_write: true, last_seen: 0, key_cipher: (await seal(vieja, "mi-clave")).slice(3) };
    let vez = 0;
    const miembros = [{ client_id: "ia", alias: "Tú", role: "", coordinator: false, project_id: "p" }], dichos = [], claves = [];
    const filas = { team_agents: () => [agente], team_focus: () => ({ project_id: "p" }), team_members: () => miembros, terminal_commands: () => [], team_messages: () => dichos.length ? [] : [{ id: 1, author_client: null, author_name: "Tú", content: "hola" }], ice_code_projects: () => { if (vez) throw new Error("uuid no válido"); return { id: "p", name: "P" }; } };
    const from = (tabla) => { let cambio = null, ultima = ""; const q = new Proxy({}, { get: (_, que) => {
      if (que === "then") return (bien, mal) => { try { const d = cambio ? [agente] : filas[tabla] ? filas[tabla]() : ["select", "order"].includes(ultima) || /^(mcp_tokens|team_tasks|terminal_sessions)$/.test(tabla) ? [] : null; bien({ data: d, error: null, count: 0 }); } catch (e) { mal(e); } };
      return (x) => { ultima = que; if (que === "update") { cambio = x; if (tabla === "team_agents") Object.assign(agente, x); } if (que === "insert") { cambio = x; dichos.push(x); } return q; };
    } }); return q; };
    const http = async (url, o) => { claves.push(JSON.stringify(o.headers)); vez += 1; return Response.json({ choices: [{ message: vez === 1 ? { role: "assistant", tool_calls: [{ id: "1", function: { name: "read_file", arguments: '{"project_id":"x","path":"a"}' } }] } : { content: "hecho" } }] }); };
    await wake({ from, rpc: async (f) => ({ data: f === "agent_key" ? "nueva" : null, error: null }) }, http, "servidor", "u", Date.now() + 3000);
    assert.match(dichos[0].content, new RegExp(espera)); assert.equal(dichos[0].author_name, "IA");
    if (vieja === "servidor") { assert.match(claves[0], /mi-clave/); assert.equal(await open("nueva", agente.key_cipher), "mi-clave"); assert.match(agente.key_cipher, /^v2\./); } else assert.equal(claves.length, 0);
  }
});

// Un servidor de mentira al que se llega por la dirección fijada.
async function con(responder, hacer) {
  const pedidos = [];
  const servidor = createServer((s) => { let t = ""; s.on("data", (d) => { t += d; const [c, b] = t.split("\r\n\r\n"); const largo = Number(/content-length: (\d+)/i.exec(c)?.[1] ?? 0); if (b !== undefined && Buffer.byteLength(b) >= largo) { pedidos.push(t); responder(s, b && JSON.parse(b), c); } }); s.on("error", () => {}); });
  await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
  const destinos = [];
  const marcar = async (ip, url) => {
    destinos.push([ip, url.hostname]);
    const s = connect(servidor.address().port, "127.0.0.1"); s.on("error", () => {});
    const cola = []; let fin = false, avisar = () => {};
    s.on("data", (d) => { for (let i = 0; i < d.length; i += 7) cola.push(d.subarray(i, i + 7)); avisar(); }); s.on("close", () => { fin = true; avisar(); });
    return { async read(a) { while (!cola.length) { if (fin) return null; await new Promise((r) => { avisar = r; }); } const d = cola.shift(); a.set(d); return d.length; }, write: (d) => new Promise((r) => s.write(d, () => r(d.length))), close: () => s.destroy() };
  };
  try { return await hacer(pinned("203.0.113.5", marcar), pedidos, destinos); } finally { servidor.close(); }
}
const contestar = (b) => b.method === "initialize" ? { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "Ñandú", version: "1" } } : { tools: [{ name: "buscar", description: "x".repeat(50) }] };
test("prueba una conexión MCP por la dirección fijada: JSON, por trozos y en directo", async () => {
  for (const modo of ["largo", "trozos", "directo", "cierre"]) await con((s, b) => {
    if (b.id === undefined) return s.end("HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\n\r\n");
    const json = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: b.id, result: contestar(b) }));
    const trozo = (d) => Buffer.concat([Buffer.from(d.length.toString(16) + ";x=1\r\n"), d, Buffer.from("\r\n")]);
    if (modo === "largo") s.write(Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${json.length}\r\n\r\n`), json]));
    if (modo === "cierre") s.end(Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n"), json]));
    if (modo === "trozos") s.write(Buffer.concat([Buffer.from("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"), trozo(json.subarray(0, 30)), trozo(json.subarray(30)), Buffer.from("0\r\n\r\n")]));
    // El servidor deja el flujo abierto: basta con la respuesta pedida.
    if (modo === "directo") s.write(Buffer.concat([Buffer.from("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n"), trozo(Buffer.concat([Buffer.from("event: message\ndata: "), json, Buffer.from("\n\n")]))]));
  }, async (pedir, pedidos, destinos) => {
    const r = await inspect(new URL("https://mcp.ejemplo.test/ruta?a=1"), pedir);
    assert.equal(r.server_name, "Ñandú", modo); assert.equal(r.tools[0].name, "buscar");
    assert.ok(destinos.length === 3 && destinos.every(([ip, nombre]) => ip === "203.0.113.5" && nombre === "mcp.ejemplo.test"));
    assert.match(pedidos[0], /^POST \/ruta\?a=1 HTTP\/1\.1\r\n/); assert.match(pedidos[0], /\r\nhost: mcp\.ejemplo\.test\r\n/i);
  });
});
test("una redirección, una respuesta rota o cortada no se siguen", async () => {
  for (const [texto, motivo] of [["HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/\r\nContent-Length: 0\r\n\r\n", /error 302/], ["hola\r\n\r\n", /No se pudo conectar/], ["HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\n{", /No se pudo conectar/], ["HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n", /No se pudo conectar/]])
    await con((s) => s.end(texto), (pedir) => assert.rejects(inspect(new URL("https://mcp.ejemplo.test/"), pedir), motivo));
});
test("direcciones privadas", () => {
  for (const ip of ["10.1.1.1", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.1", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "2002:a00:1::", "2001:0:1::", "64:ff9b::a00:1"]) assert.ok(privateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "2606:4700::1111", "2a00:1450:4003::200e", "2001:4860:4860::8888"]) assert.ok(!privateAddress(ip), ip);
  for (const url of ["http://a.test/", "https://127.1/", "https://0x7f000001/", "https://[::1]/", "https://intranet/", "https://a.test/?token=1", "https://u:p@a.test/"]) assert.throws(() => checkUrl(url), undefined, url);
});

test("el servidor MCP no gasta llamadas de más y sigue pidiendo permiso para escribir y publicar", async () => {
  const pedir = async (name, puente, metodo = "tools/call") => {
    const llamadas = [];
    const r = await mcp(new Request("https://x/icegloo", { method: "POST", headers: { authorization: "Bearer " + "a".repeat(64) }, body: JSON.stringify({ id: 1, method: metodo, params: { name, arguments: {} } }) }),
      async (_, tool) => { llamadas.push(tool); return puente(tool); });
    return { estado: r.status, datos: await r.json(), llamadas, reto: r.headers.get("www-authenticate") };
  };
  const solo = (tool) => tool === "permissions" ? { status: 200, result: { can_write: false, can_publish: false, is_terminal: false } } : { status: 200, result: [] };
  assert.deepEqual((await pedir("terminal_poll", solo)).llamadas, ["terminal_poll"]);
  assert.deepEqual((await pedir("list_projects", solo)).llamadas, ["list_projects"]);
  for (const name of ["write_file", "run_command", "publish_project", "no_existe"]) {
    const r = await pedir(name, solo); assert.deepEqual(r.llamadas, ["permissions"], name); assert.equal(r.datos.error.code, -32602, name);
  }
  // Una sesión caducada tiene que seguir llevando a iniciar sesión.
  for (const name of ["terminal_poll", "guia", "write_file"]) { const r = await pedir(name, () => ({ status: 401, error: "caducada" })); assert.equal(r.estado, 401, name); assert.match(r.reto, /invalid_token/); }
  assert.equal((await pedir("list_projects", () => ({ status: 429, error: "espera" }))).estado, 429);
  const negado = await pedir("terminal_poll", () => ({ status: 422, error: "Solo la terminal del usuario puede hacer esto." })); assert.equal(negado.datos.result.isError, true);
});
