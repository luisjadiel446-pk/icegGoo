// Comprobaciones del código sin instalar nada: npm test
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const read = (name) => readFile(new URL("../" + name, import.meta.url), "utf8");
const list = (folder) => readdir(new URL("../" + folder, import.meta.url));
const index = await read("index.html");
const code = new Map(await Promise.all((await list("js/")).map(async (name) => [name, await read("js/" + name)])));

test("todo el JavaScript se puede leer", () => {
  for (const [name, source] of code) assert.doesNotThrow(() => new vm.Script(source), name);
});

test("cada id que usa el código existe en su página", async () => {
  const oauth = await read("oauth.html");
  for (const [name, source] of code) {
    if (name === "runner.js") continue;
    const page = name === "oauth.js" ? oauth : index;
    for (const [, id] of source.matchAll(/byId\("([^"]+)"\)/g)) assert.ok(page.includes(`id="${id}"`), `${name}: falta #${id}`);
  }
});

test("no hay ids repetidos", () => {
  const ids = [...index.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test("la caché sin conexión incluye todos los archivos de la página", async () => {
  const sw = await read("sw.js");
  const files = [...sw.matchAll(/"\.\/([^"]*)"/g)].map((match) => match[1]).filter(Boolean);
  for (const file of files) await read(file);
  for (const page of ["index.html", "oauth.html", "runner.html"])
    for (const [, file] of (await read(page)).matchAll(/(?:src|href)="((?:js|css|vendor)\/[^"]+)"/g)) assert.ok(files.includes(file), `sw.js: falta ${file}`);
});

test("la versión es la misma en todas partes", async () => {
  const { version } = JSON.parse(await read("package.json"));
  assert.ok(code.get("config.js").includes(`version: "${version}"`), "ejecuta npm run version:sync");
  assert.ok((await read("sw.js")).includes(`icegloo-shell-${version}"`), "ejecuta npm run version:sync");
});

test("no hay claves secretas en el código público", () => {
  for (const [name, source] of code) assert.ok(!/sb_secret_|service_role["']?\s*[:=]\s*["']/.test(source), name);
});

function platform(extra = {}) {
  const sent = [];
  const window = { ICEGLOO_CONFIG: { version: "2.0.0", siteUrl: "https://web.test/" }, ...extra(sent) };
  const context = vm.createContext({ window, URL, location: { origin: "https://localhost", pathname: "/index.html" }, document: { documentElement: { dataset: {} } }, fetch });
  vm.runInContext(code.get("plataforma.js"), context);
  return { app: window.IcePlataforma, sent };
}
const windowsShell = (sent) => ({ chrome: { webview: { postMessage: (message) => sent.push(message) } } });

test("la app acepta solo enlaces de entrada válidos", () => {
  const { app, sent } = platform(windowsShell);
  const got = [];
  app.receive("icegloo://login?code=codigo-antes-de-cargar");
  app.listenLogin((result) => got.push(result));
  app.receive("icegloo://otra?code=codigo-valido-123");
  app.receive("https://login?code=codigo-valido-123");
  app.receive("no es un enlace");
  app.receive("icegloo://login?code=<script>");
  assert.equal(JSON.stringify(got), JSON.stringify([{ code: "codigo-antes-de-cargar" }, { error: true }]));
  assert.equal(sent[0].method, "ready");
  assert.equal(app.kind, "windows");
  assert.equal(app.webUrl(), "https://web.test/");
});

test("compara versiones por número", () => {
  const { app } = platform(() => ({}));
  assert.equal(app.kind, "web");
  assert.ok(app.newer("2.10.0", "2.9.9"));
  assert.ok(!app.newer("2.0.0", "2.0.0"));
  assert.ok(!app.newer("1.9.0", "2.0.0"));
});

test("administración nunca borra archivos de otra carpeta", async () => {
  // Las clases con parámetros "public" se reescriben para poder quitar los tipos.
  const source = (await read("supabase/functions/admin/admin.ts"))
    .replace("constructor(message: string, public status = 422) { super(message); }", "status; constructor(message, status = 422) { super(message); this.status = status; }");
  const { run } = await import("data:text/javascript," + encodeURIComponent(stripTypeScriptTypes(source)));
  const owner = "00000000-0000-0000-0000-00000000000a";
  const removed = [];
  const row = { id: owner, title: "x", owner_id: owner, files: [{ path: owner + "/1/0" }, { path: "otra-persona/1/0" }], images: ["otra-persona/icon", owner + "/1/icon"] };
  const query = (table) => {
    const answer = { data: table === "ice_admins" ? { slot: 1 } : row, error: null };
    const chain = { then: (done) => done(answer) };
    for (const name of ["select", "eq", "maybeSingle", "insert", "delete"]) chain[name] = () => chain;
    return chain;
  };
  const db = {
    auth: { getUser: async () => ({ data: { user: { id: owner } }, error: null }) },
    from: query,
    storage: { from: () => ({ remove: async (paths) => removed.push(...paths) }) }
  };
  const jwt = "x." + btoa(JSON.stringify({ amr: [{ method: "password", timestamp: 1000 }] })) + ".x";
  await run(db, jwt, { action: "delete_item", id: owner }, 1010);
  assert.deepEqual(removed, [owner + "/1/0", owner + "/1/icon"]);
});
