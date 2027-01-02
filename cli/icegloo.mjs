#!/usr/bin/env node
// IceGloo desde la terminal (Termux, Linux, macOS, Windows). Sin dependencias; necesita Node 18 o más.
// Usa el mismo conector MCP e inicio de sesión que las IA.
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { appendFile, chmod, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, hostname, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

const MCP = process.env.ICEGLOO_MCP || "https://ptwlwzbhjwdrreeyiisu.supabase.co/functions/v1/icegloo";
const AUTH = process.env.ICEGLOO_AUTH || "https://uwqmmnlxapcxejtnnhzs.supabase.co/functions/v1/mcp-oauth";
const HOME = path.join(process.env.ICEGLOO_HOME || path.join(homedir(), ".icegloo"));
const SESSION = path.join(HOME, "session.json");
const META = ".icegloo.json";

const HELP = `IceGloo en la terminal

  icegloo login [--publicar]   Inicia sesión (con --publicar pide permiso para publicar)
  icegloo logout               Borra la sesión de este equipo
  icegloo list                 Tus proyectos
  icegloo create <nombre>      Crea un proyecto vacío
  icegloo clone <proyecto> [carpeta]
  icegloo status               Qué cambiaste
  icegloo pull                 Trae los cambios de IceGloo
  icegloo push                 Sube tus cambios
  icegloo publish <título>     Publica el proyecto en la Store
  icegloo rm <archivo>         Borra un archivo aquí y en IceGloo
  icegloo mv <actual> <nuevo>  Renombra un archivo aquí y en IceGloo
  icegloo apk <archivo.apk> <título>   Publica un APK en la Store
  icegloo chat                 Lee el chat del equipo
  icegloo send <mensaje>       Escribe en el chat del equipo
  icegloo servir [carpeta]     Conecta este equipo con tus IA. Autorizas a cada una una vez, desde
                               IceGloo o escribiéndole el código, y trabaja sin volver a preguntar
  icegloo terminal             Deja que tus IA pidan comandos (apruebas cada uno)
      --web                    También puedes aprobar desde la app de IceGloo (sección Termux)
      --aislar                 Opcional: los comandos solo ven la carpeta del proyecto
                               (sin esto, un comando aprobado puede hacer lo mismo que tú)`;

class Fail extends Error {}
const hash = (text) => createHash("sha256").update(text).digest("hex");
const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));
// Los nombres y textos vienen del servidor: sin códigos que manejen la terminal.
const clean = (text) => String(text).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
const say = (text) => console.log(clean(text));
// Las mismas reglas que el servidor: nada que salga de la carpeta.
const safe = (name) => typeof name === "string" && name.length <= 80 && /^[\w. /-]+$/.test(name)
  && !name.split("/").some((part) => !part.trim() || part.startsWith("."));

// ---- Sesión ----
function openBrowser(url) {
  const [command, args] = process.env.TERMUX_VERSION ? ["termux-open-url", [url]]
    : process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["explorer", [url]] : ["xdg-open", [url]];
  if (process.env.ICEGLOO_NO_BROWSER) return;
  spawn(command, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

async function post(url, body, form = false) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" },
    body: form ? new URLSearchParams(body) : JSON.stringify(body),
  }).catch(() => { throw new Fail("No hay conexión con IceGloo."); });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Fail(result?.error_description || "IceGloo no respondió.");
  return result;
}

async function login(wantsPublish) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("hex");
  let finish;
  const code = new Promise((resolve, reject) => { finish = { resolve, reject }; });
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
    const value = url.searchParams.get("code");
    response.end(value ? "Listo. Vuelve a la terminal." : "No se autorizó el acceso.");
    if (value) finish.resolve(value); else finish.reject(new Fail("No se autorizó el acceso."));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const redirect = `http://127.0.0.1:${server.address().port}/callback`;
  const timer = setTimeout(() => finish.reject(new Fail("Se acabó el tiempo. Repite icegloo login.")), 10 * 60_000);
  try {
    const client = await post(AUTH + "/register", { client_name: "IceGloo terminal", redirect_uris: [redirect] });
    const url = AUTH + "/authorize?" + new URLSearchParams({
      response_type: "code", client_id: client.client_id, redirect_uri: redirect, state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    });
    say("Abre esta dirección, inicia sesión y permite leer y escribir" + (wantsPublish ? " y publicar" : "") + ":\n\n" + url + "\n");
    openBrowser(url);
    const grant = await post(AUTH + "/token", {
      grant_type: "authorization_code", code: await code, code_verifier: verifier, client_id: client.client_id, redirect_uri: redirect,
    }, true);
    await mkdir(HOME, { recursive: true, mode: 0o700 });
    await writeFile(SESSION, JSON.stringify({ token: grant.access_token, expires: Date.now() + grant.expires_in * 1000 }), { mode: 0o600 });
    await chmod(SESSION, 0o600);
    say("Sesión iniciada. Dura 30 días.");
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
  }
}

// ---- Conector ----
let cached;
async function token() {
  cached ??= await readJson(SESSION).catch(() => null);
  if (!cached || cached.expires < Date.now()) throw new Fail("Primero inicia sesión: icegloo login");
  return cached.token;
}

async function tool(name, args = {}) {
  const response = await fetch(MCP, {
    method: "POST", redirect: "error",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer " + await token() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  }).catch(() => { throw new Fail("No hay conexión con IceGloo."); });
  if (response.status === 401) throw new Fail("La sesión ya no sirve. Repite: icegloo login");
  const message = await response.json().catch(() => null);
  if (!message) throw new Fail("IceGloo no respondió.");
  if (message.error) {
    if (["publish_project", "prepare_apk_upload", "publish_apk"].includes(name)) throw new Fail("Sin permiso para publicar. Repite: icegloo login --publicar");
    throw new Fail(message.error.message);
  }
  const text = message.result.content[0].text;
  if (message.result.isError) throw new Fail(text);
  return JSON.parse(text);
}

// ---- Carpeta del proyecto ----
async function findRoot() {
  for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
    const meta = await readJson(path.join(dir, META)).catch((error) => { if (error.code === "ENOENT") return null; throw new Fail(META + " está dañado."); });
    if (meta) return { dir, meta };
    if (path.dirname(dir) === dir) throw new Fail("Esta carpeta no es un proyecto. Usa: icegloo clone <proyecto>");
  }
}
// Borra lo que haya (si es un enlace, borra el enlace y no su destino) y crea el archivo nuevo.
async function replace(file, content) {
  await rm(file, { force: true });
  await writeFile(file, content, { flag: "wx" });
}
const saveMeta = (dir, meta) => replace(path.join(dir, META), JSON.stringify(meta, null, 2) + "\n");

// No sigue enlaces que apunten fuera del proyecto.
async function inside(dir, name) {
  if (!safe(name)) throw new Fail("Nombre de archivo no válido: " + name);
  let current = dir;
  for (const part of name.split("/")) {
    current = path.join(current, part);
    const info = await lstat(current).catch(() => null);
    if (info?.isSymbolicLink()) throw new Fail("Hay un enlace simbólico en la ruta: " + name);
  }
  return current;
}
const local = async (dir, name) => readFile(await inside(dir, name), "utf8").catch((error) => { if (error.code === "ENOENT") return null; throw error; });
async function put(dir, name, content) {
  const file = await inside(dir, name);
  await mkdir(path.dirname(file), { recursive: true });
  await replace(file, content);
}

async function localFiles(dir, prefix = "") {
  const found = [];
  for (const entry of await readdir(path.join(dir, prefix), { withFileTypes: true })) {
    const name = prefix ? prefix + "/" + entry.name : entry.name;
    if (entry.name.startsWith(".") || entry.name === "node_modules" || name.endsWith(".remoto")) continue;
    if (entry.isDirectory()) found.push(...await localFiles(dir, name));
    else if (entry.isFile()) found.push(name);
  }
  return found;
}

async function remoteFiles(project_id) {
  const project = await tool("read_project", { project_id });
  const files = {};
  for (const item of project.files) {
    if (!safe(item.path)) { say("Se omite (nombre no válido): " + item.path); continue; }
    const file = await tool("read_file", { project_id, path: item.path });
    files[item.path] = typeof file.content === "string" ? file.content : null; // null: binario
  }
  return files;
}

async function changes(dir, meta) {
  const changed = [], missing = [], skipped = [];
  const names = await localFiles(dir);
  for (const name of names) {
    if (!safe(name)) { skipped.push(name); continue; }
    if (meta.files[name] === "binario") continue;
    const content = await local(dir, name);
    if (content.includes("\u0000") || content.includes("\ufffd")) { skipped.push(name); continue; }
    if (hash(content) !== meta.files[name]) changed.push({ name, content, fresh: !(name in meta.files) });
  }
  for (const [name, base] of Object.entries(meta.files)) if (base !== "binario" && !names.includes(name)) missing.push(name);
  return { changed, missing, skipped };
}

// ---- Órdenes ----
async function findProject(query) {
  const projects = await tool("list_projects");
  const found = projects.filter((p) => p.id === query || p.id.startsWith(query) || p.name.toLowerCase() === query.toLowerCase());
  if (!found.length) throw new Fail("No encuentro ese proyecto. Mira: icegloo list");
  if (found.length > 1) throw new Fail("Hay varios con ese nombre. Usa el ID de: icegloo list");
  return found[0];
}

async function clone(query, target) {
  if (!query) throw new Fail("Falta el proyecto: icegloo clone <nombre o ID>");
  const project = await findProject(query);
  const dir = path.resolve(target || project.name.replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/^\.+/, "").trim() || project.id);
  await mkdir(dir, { recursive: true });
  if ((await readdir(dir)).length) throw new Fail("La carpeta ya tiene cosas: " + dir);
  const root = await realpath(dir);
  const meta = { project_id: project.id, name: project.name, files: {} };
  for (const [name, content] of Object.entries(await remoteFiles(project.id))) {
    if (content === null) { meta.files[name] = "binario"; say("Binario, se queda en IceGloo: " + name); continue; }
    await put(root, name, content);
    meta.files[name] = hash(content);
  }
  await saveMeta(root, meta);
  say(`Clonado «${project.name}» en ${dir}`);
}

async function status() {
  const { dir, meta } = await findRoot();
  const { changed, missing, skipped } = await changes(dir, meta);
  say("Proyecto: " + meta.name);
  for (const file of changed) say((file.fresh ? "nuevo:      " : "modificado: ") + file.name);
  for (const name of missing) say("borrado aquí (en IceGloo sigue): " + name);
  for (const name of skipped) say("no se puede subir: " + name);
  if (!changed.length && !missing.length) say("Sin cambios.");
}

async function pull() {
  const { dir, meta } = await findRoot();
  const remote = await remoteFiles(meta.project_id);
  let count = 0;
  for (const [name, content] of Object.entries(remote)) {
    if (content === null) { meta.files[name] = "binario"; continue; }
    const theirs = hash(content);
    if (theirs === meta.files[name]) continue;
    const mine = await local(dir, name);
    if (mine === null || mine === content || hash(mine) === meta.files[name]) {
      await put(dir, name, content);
      await rm((await inside(dir, name)) + ".remoto", { force: true });
      say("actualizado: " + name);
    } else {
      await replace((await inside(dir, name)) + ".remoto", content);
      say(`CONFLICTO: ${name}. La versión de IceGloo quedó en ${name}.remoto; junta los cambios y haz push.`);
    }
    meta.files[name] = theirs;
    count += 1;
  }
  for (const name of Object.keys(meta.files)) {
    if (name in remote) continue;
    delete meta.files[name];
    say("borrado en IceGloo (tu copia se queda): " + name);
    count += 1;
  }
  await saveMeta(dir, meta);
  if (!count) say("Ya estás al día.");
}

async function push() {
  const { dir, meta } = await findRoot();
  const { changed, missing, skipped } = await changes(dir, meta);
  for (const name of skipped) say("no se puede subir: " + name);
  for (const name of missing) say("borrado solo aquí (para borrarlo en IceGloo: icegloo rm " + name + ")");
  if (!changed.length) return say("No hay nada que subir.");
  // Si IceGloo cambió desde tu último pull, no se sube nada.
  const project = await tool("read_project", { project_id: meta.project_id });
  const exists = new Set(project.files.map((file) => file.path));
  for (const file of changed) {
    if (!exists.has(file.name)) continue;
    const theirs = (await tool("read_file", { project_id: meta.project_id, path: file.name })).content;
    if (theirs === file.content) continue;
    if (typeof theirs !== "string" || hash(theirs) !== meta.files[file.name]) throw new Fail(`${file.name} cambió en IceGloo. Primero: icegloo pull`);
  }
  for (const file of changed) {
    await tool("write_file", { project_id: meta.project_id, path: file.name, content: file.content });
    meta.files[file.name] = hash(file.content);
    await saveMeta(dir, meta);
    await rm((await inside(dir, file.name)) + ".remoto", { force: true });
    say("subido: " + file.name);
  }
}

const yes = async (question) => /^s(i|í)?$/i.test((await ask(question + " (s/N) ")).trim());

// Ruta escrita por el usuario (relativa a donde está) -> nombre dentro del proyecto.
async function projectName(dir, typed) {
  const name = path.relative(await realpath(dir), path.resolve(await realpath(process.cwd()), typed)).split(path.sep).join("/");
  if (!safe(name)) throw new Fail("Nombre de archivo no válido: " + typed);
  return name;
}

// Antes de borrar o renombrar: que IceGloo no tenga cambios que no has visto.
async function unchanged(meta, name) {
  const theirs = (await tool("read_file", { project_id: meta.project_id, path: name })).content;
  if (meta.files[name] !== "binario" && (typeof theirs !== "string" || hash(theirs) !== meta.files[name])) throw new Fail(`${name} cambió en IceGloo o no lo tienes. Primero: icegloo pull`);
}

async function remove(typed) {
  const { dir, meta } = await findRoot();
  if (!typed) throw new Fail("Falta el archivo: icegloo rm <archivo>");
  const name = await projectName(dir, typed);
  await unchanged(meta, name);
  const file = await inside(dir, name);
  const content = await local(dir, name);
  const edited = content !== null && meta.files[name] !== "binario" && hash(content) !== meta.files[name];
  if (!await yes(`¿Borrar ${name} aquí y en IceGloo?` + (edited ? " Tienes cambios sin subir que se perderán." : ""))) return say("No se borró.");
  await tool("delete_file", { project_id: meta.project_id, path: name });
  await rm(file, { force: true });
  delete meta.files[name];
  await saveMeta(dir, meta);
  say("borrado: " + name);
}

async function move(from, to) {
  const { dir, meta } = await findRoot();
  if (!from || !to) throw new Fail("Uso: icegloo mv <actual> <nuevo>");
  const name = await projectName(dir, from), next = await projectName(dir, to);
  await unchanged(meta, name);
  const source = await inside(dir, name), target = await inside(dir, next);
  if (await lstat(target).catch(() => null)) throw new Fail("Ya existe aquí: " + next);
  await tool("rename_file", { project_id: meta.project_id, path: name, new_path: next });
  if (await lstat(source).catch(() => null)) {
    await mkdir(path.dirname(target), { recursive: true });
    await rename(source, target);
  }
  meta.files[next] = meta.files[name];
  delete meta.files[name];
  await saveMeta(dir, meta);
  say(`renombrado: ${name} -> ${next}. Revisa los archivos que lo mencionaban.`);
}

async function apk(args) {
  const update = args.indexOf("--actualizar");
  const publication_id = update < 0 ? undefined : args.splice(update, 2)[1];
  const [file, ...words] = args;
  const title = words.join(" ").trim();
  if (!file || !title) throw new Fail('Uso: icegloo apk <archivo.apk> "Título"');
  if (!/\.apk$/i.test(file)) throw new Fail("El archivo debe terminar en .apk");
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw new Fail("No encuentro el archivo: " + file);
  if (!info.size || info.size > 50 * 1024 * 1024) throw new Fail("El APK está vacío o pasa de 50 MB.");
  if (!await yes(`«${title}» quedará visible para CUALQUIERA. ¿Publicar ${path.basename(file)}?`)) return say("No se publicó.");
  const upload = await tool("prepare_apk_upload", { size_bytes: info.size });
  say("Subiendo…");
  const response = await fetch(upload.upload_url, { method: "PUT", headers: upload.headers ?? { "Content-Type": upload.content_type }, body: await readFile(file) })
    .catch(() => { throw new Fail("Se cortó la subida."); });
  if (!response.ok) throw new Fail("No se pudo subir el APK (" + response.status + ").");
  const done = await tool("publish_apk", { upload_id: upload.upload_id, title, file_name: path.basename(file), ...(publication_id ? { publication_id } : {}) });
  say((done.updated ? "APK actualizado" : "APK publicado") + ". ID: " + done.published);
}

const ask = (question) => new Promise((resolve) => {
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  reader.question(question, (answer) => { resolve(answer); reader.close(); });
  reader.on("close", () => resolve(""));
});

async function publish(title) {
  const { meta } = await findRoot();
  if (!title) throw new Fail('Falta el título: icegloo publish "Mi juego"');
  const answer = await ask(`«${title}» quedará visible para CUALQUIERA (se publica lo que ya subiste). ¿Publicar? (s/N) `);
  if (!/^s(i|í)?$/i.test(answer.trim())) return say("No se publicó.");
  await tool("publish_project", { project_id: meta.project_id, title });
  say("Publicado en la Store.");
}

async function chat() {
  for (const message of await tool("read_messages")) say(`[${message.from_user ? "Tú" : message.from}] ${message.content}`);
}

// ---- Terminal para las IA ----
const DISTRO = "debian";
const SCRIPT = ".icegloo-comando.sh";
const LIMIT = 30_000;
// Lo que sigue vivo pasado este tiempo se queda encendido y la terminal atiende lo siguiente.
const WAIT = Number(process.env.ICEGLOO_WAIT) || 30_000;
const running = new Map(); // número -> proceso que se quedó encendido (o ya terminó)
let jobs = 0;
const active = new Set(); // cómo parar lo que se está ejecutando ahora
let scripts = 0;
// Lo que se va a aprobar se ve tal cual: nada de caracteres que oculten o reordenen texto.
const visible = (text) => String(text).replace(/[^\n\x20-\x7e\u00a1-\u024f]/g, (c) => `\\u{${c.codePointAt(0).toString(16)}}`);
const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";

// Aislado: solo lo necesario para que funcionen los programas. Si no, tus mismas variables, como cuando escribes tú.
const childEnv = (isolated) => !isolated ? process.env : Object.fromEntries(["PATH", "HOME", "PREFIX", "TMPDIR", "LANG", "LD_PRELOAD", "TERMUX_VERSION", "ANDROID_ROOT", "ANDROID_DATA"]
  .filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));

const WINDOWS = process.platform === "win32";
// En Windows no hay grupos de procesos: se apaga el árbol entero por su raíz.
const kill = (pid) => { try { if (WINDOWS) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }); else process.kill(-pid, "SIGKILL"); } catch {} };
const alive = (pid) => { try { process.kill(WINDOWS ? pid : -pid, 0); return true; } catch { return false; } };
const stopAll = () => { for (const stop of active) stop(); for (const job of running.values()) if (alive(job.pid)) kill(job.pid); };

// PowerShell 5 necesita la marca inicial para leer tildes. Lo del final da el código de lo último que se ejecutó.
const forPowerShell = (command) => `\ufeff${command}\r\n$bien = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $bien) { exit 1 }\r\n`;
// Se lanza desde fuera: un «exit» dentro del propio proceso se comería la salida que aún no se ha escrito.
const powerShell = (script) => "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; $ProgressPreference = 'SilentlyContinue'; "
  + `& '${script.replaceAll("'", "''")}' | Out-String -Stream -Width 300; $bien = $?; if ($LASTEXITCODE) { exit $LASTEXITCODE }; if (-not $bien) { exit 1 }`;

// «free»: lo lanza «icegloo servir». Puede haber varios a la vez y en cualquier carpeta.
async function execute(root, command, isolated, keep = true, free = false) {
  const script = free && !isolated ? path.join(tmpdir(), `icegloo-${process.pid}-${++scripts}.${WINDOWS ? "ps1" : "sh"}`) : path.join(root, free ? `.icegloo-comando-${++scripts}.sh` : SCRIPT);
  if (free) await writeFile(script, WINDOWS ? forPowerShell(command) : command + "\n", { mode: 0o600, flag: "wx" });
  else await replace(script, command + "\n");
  const inner = "cd /proyecto && exec /bin/sh " + path.basename(script);
  const file = free ? quote(script) : SCRIPT;
  const [program, args] = isolated
    ? ["proot-distro", ["login", DISTRO, "--isolated", "--bind", root + ":/proyecto", "--", "/bin/sh", "-c", inner]]
    : WINDOWS ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", powerShell(script)]]
    : ["sh", ["-c", "if command -v bash >/dev/null; then exec bash " + file + "; else exec sh " + file + "; fi"]];
  let stop = () => {};
  try {
    return await new Promise((resolve) => {
      let output = "", cut = false, timer, done = false;
      const child = spawn(program, args, { cwd: root, env: childEnv(isolated), stdio: ["ignore", "pipe", "pipe"], detached: !WINDOWS, windowsHide: true });
      const job = { pid: child.pid, command, code: null, output: () => (cut ? "[...recortado]\n" : "") + output };
      const collect = (chunk) => { output += chunk; if (output.length > LIMIT) { output = output.slice(-LIMIT); cut = true; } };
      const finish = (exit_code, note) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        let text = job.output();
        if (note) {
          const number = ++jobs;
          running.set(number, job);
          text += `\n[Sigue encendido como proceso ${number}. Ver su salida: icegloo:ver ${number} · Apagarlo: icegloo:parar ${number}]`;
        }
        resolve({ output: text, exit_code });
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      stop = () => { if (!done) kill(child.pid); };
      active.add(stop);
      if (keep) timer = setTimeout(() => finish(0, true), WAIT);
      child.on("error", (error) => { collect("No se pudo ejecutar: " + error.message); finish(127); });
      child.on("exit", (code) => {
        job.code = code ?? 137;
        // Algo lanzado con & puede seguir usando la salida: se da por terminado el comando y eso se queda encendido.
        setTimeout(() => finish(job.code, keep && alive(child.pid)), 500);
      });
      child.on("close", (code) => finish(code ?? 137, keep && alive(child.pid)));
    });
  } finally {
    active.delete(stop);
    await rm(script, { force: true });
  }
}

// Órdenes para la propia terminal: ver y apagar lo que se quedó encendido.
function control(command) {
  const [, action, number] = /^\s*icegloo:(procesos|ver|parar)(?:\s+(\d+))?\s*$/.exec(command) || [];
  if (!action) return { output: "Orden no válida. Usa icegloo:procesos, icegloo:ver N o icegloo:parar N.", exit_code: 2 };
  const state = (job) => alive(job.pid) ? "encendido" : `terminado (código ${job.code ?? "?"})`;
  if (action === "procesos") {
    const list = [...running].map(([n, job]) => `${n}. ${state(job)}: ${job.command.split("\n")[0].slice(0, 120)}`);
    return { output: list.join("\n") || "No hay procesos.", exit_code: 0 };
  }
  const job = running.get(Number(number));
  if (!job) return { output: "No existe ese proceso. Mira icegloo:procesos.", exit_code: 1 };
  if (action === "ver") return { output: `[${state(job)}]\n${job.output()}`, exit_code: 0 };
  kill(job.pid);
  return { output: "Apagado el proceso " + number + ".", exit_code: 0 };
}

// Comprueba en este teléfono que desde dentro no se ve la sesión.
async function checkIsolation(root) {
  const session = quote(SESSION);
  const test = await execute(root, `test -d /proyecto || exit 3\ntest -e ${session} && exit 4\ntest -e /proc/${process.pid}/root${session} && exit 5\necho AISLADO`, true, false);
  if (test.exit_code === 4) throw new Fail("El aislamiento NO funciona: desde dentro se ve tu sesión. No se abre la terminal.");
  if (test.exit_code === 5) return say("AVISO: a través de /proc se puede llegar a tu sesión. El aislamiento es parcial: revisa cada comando.\n");
  if (test.exit_code !== 0 || !test.output.includes("AISLADO")) {
    throw new Fail(`No pude abrir el Linux aislado. Instálalo una vez:\n  pkg install proot-distro\n  proot-distro install ${DISTRO}\n(o quita --aislar)\n\n${test.output}`);
  }
}

async function terminal(args) {
  const isolated = args.includes("--aislar");
  const web = args.includes("--web");
  const found = await findRoot();
  const root = await realpath(found.dir);
  const project_id = found.meta.project_id;
  const holds = (folder) => (folder + path.sep).startsWith(root + path.sep);
  if (holds(path.resolve(homedir())) || holds(path.resolve(HOME))) throw new Fail("Abre la terminal en la carpeta de un proyecto, no en tu carpeta personal.");
  if (root.includes(":")) throw new Fail("La ruta de la carpeta no puede llevar «:».");
  if (!process.stdin.isTTY && !process.env.ICEGLOO_TERMINAL_TEST) throw new Fail("Hace falta una terminal donde puedas aprobar los comandos.");
  process.chdir(root);
  await token();
  if (isolated) await checkIsolation(root);
  else say("Ojo: cada comando que apruebes puede hacer lo mismo que tú en esta terminal (archivos, claves, tu sesión). Léelo antes de escribir s. Para encerrarlo en el proyecto: icegloo terminal --aislar\n");

  // Las respuestas solo cuentan mientras se está preguntando.
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  reader.on("close", () => { closed = true; });
  // Ctrl+C o cerrar la sesión: apaga todo lo que abrieron las IA y sale.
  const quit = () => { stopAll(); rm(path.join(root, SCRIPT), { force: true }).finally(() => process.exit(130)); };
  reader.on("SIGINT", quit);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.once(signal, quit);
  // Vale la primera respuesta: la del teclado o, con --web, la de la app.
  const approve = (id) => new Promise((resolve) => {
    if (closed) return resolve(false);
    const keyboard = new AbortController();
    let timer = null;
    const done = (ok) => { clearTimeout(timer); reader.off("close", no); keyboard.abort(); resolve(ok); };
    const no = () => done(false);
    reader.once("close", no);
    reader.question(web ? "¿Ejecutar? (s/N, o decide en la app) " : "¿Ejecutar? (s/N) ", { signal: keyboard.signal }, (answer) => done(/^s(i|í)?$/i.test(answer.trim())));
    const check = async () => {
      const found = (await poll().catch(() => null))?.find((item) => item.id === id);
      if (keyboard.signal.aborted) return;
      if (found?.decision) { say(found.decision === "aprobado" ? "\nAprobado desde la app." : "\nRechazado desde la app."); done(found.decision === "aprobado"); return; }
      timer = setTimeout(check, Number(process.env.ICEGLOO_POLL) || 4000);
    };
    if (web) check();
  });
  const poll = () => tool("terminal_poll", { project_id, isolated });
  const finish = (command_id, status, extra = {}) => tool("terminal_finish", { project_id, command_id, status, ...extra });

  await poll();
  say(`Terminal lista para «${found.meta.name}»${isolated ? " (aislada)" : ""}. Tus IA la usan si este es el «Proyecto de la IA». Ctrl+C para cerrar.`);
  // Sigue avisando de que está abierta mientras decides o se ejecuta algo.
  let busy = false;
  const beat = setInterval(() => { if (busy) poll().catch(() => {}); }, 8000);
  try {
    while (!closed) {
      let queue = [];
      try { queue = await poll(); } catch (error) { say(error.message); if (/sesión/i.test(error.message)) break; }
      for (const item of queue) {
        busy = true;
        console.log(`\n${clean(item.author_name)} pide ejecutar:\n` + visible(item.command).split("\n").map((line) => "  | " + line).join("\n"));
        try {
          if (!await approve(item.id)) {
            await finish(item.id, "rechazado");
            say("Rechazado.");
          } else {
            await finish(item.id, "ejecutando");
            let result, before;
            try {
              if (/^\s*icegloo:/.test(item.command)) result = control(item.command);
              else {
                // Algo que sigue encendido podría haber cambiado a qué proyecto apunta la carpeta.
                if ((await findRoot()).meta.project_id !== project_id) throw new Fail("La carpeta ya no apunta a este proyecto. Vuelve a descargarlo con icegloo clone.");
                await pull();
                before = (await findRoot()).meta;
                result = await execute(root, item.command, isolated);
              }
            } catch (error) {
              result = { output: "La terminal no pudo ejecutarlo: " + error.message, exit_code: 1 };
            }
            // Un comando no puede tocar los datos que ligan la carpeta a su proyecto.
            if (before) await saveMeta(root, before);
            console.log(clean(result.output));
            say(`(código ${result.exit_code})`);
            await appendFile(path.join(HOME, "comandos.log"), JSON.stringify({ at: new Date().toISOString(), project_id, by: item.author_name, command: item.command, exit_code: result.exit_code }) + "\n", { mode: 0o600 });
            await finish(item.id, "terminado", result);
          }
        } catch (error) { say("No se pudo completar: " + error.message); }
        busy = false;
      }
      if (!closed) await new Promise((resolve) => setTimeout(resolve, Number(process.env.ICEGLOO_POLL) || 4000));
    }
  } finally {
    clearInterval(beat);
    reader.close();
    stopAll();
  }
}

// ---- Servidor: la IA autorizada trabaja sin preguntar por cada comando ----
// Sin letras ni números que se confundan al copiarlo.
const newCode = () => Array.from({ length: 10 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[randomInt(31)]).join("");
const expand = (folder) => folder.replace(/^~(?=$|[\\/])/, () => homedir());

async function serve(args) {
  const isolated = args.includes("--aislar");
  if (isolated && WINDOWS) throw new Fail("--aislar solo funciona en Termux y Linux.");
  const folder = args.find((arg) => !arg.startsWith("--"));
  if (folder) { try { process.chdir(path.resolve(expand(folder))); } catch { throw new Fail("No existe esa carpeta: " + folder); } }
  const root = await realpath(process.cwd());
  // Dentro de un proyecto descargado sirve a ese; en otra carpeta, al que elijas para tus IA.
  const project_id = (await findRoot().catch((error) => { if (/^Esta carpeta no/.test(error.message)) return null; throw error; }))?.meta.project_id;
  try { await token(); } catch { await login(false); }
  if (isolated) await checkIsolation(root);

  const session = randomUUID();
  const system = WINDOWS ? "Windows · PowerShell" : process.env.TERMUX_VERSION ? "Android (Termux) · bash" : process.platform === "darwin" ? "macOS · sh" : "Linux · sh";
  const info = `${system} · ${hostname()} · ${isolated ? "/proyecto (aislada)" : root}`;
  const base = { session, ...(project_id ? { project_id } : {}) };
  const ask = (extra) => tool("terminal_poll", { ...base, isolated, info, ...extra });
  const finish = (command_id, status, extra = {}) => tool("terminal_finish", { ...base, command_id, status, ...extra });

  let closing = false;
  const quit = async () => {
    if (closing) return process.exit(130);
    closing = true;
    stopAll();
    say("\nCerrando. Tus IA ya no pueden usar este equipo.");
    await Promise.race([ask({ close: true }).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, quit);

  async function attend(item) {
    const name = clean(item.author_name);
    console.log(`\n▶ ${name}${item.folder ? ` en ${visible(item.folder)}` : ""}\n` + visible(item.command).split("\n").map((line) => "  | " + line).join("\n"));
    let result;
    try {
      if (/^\s*icegloo:/.test(item.command)) result = control(item.command);
      else {
        const where = isolated ? root : path.resolve(root, expand(item.folder || "."));
        if (isolated && item.folder) throw new Fail("En modo aislado no se puede cambiar de carpeta con folder: usa cd dentro del comando.");
        if (!(await stat(where).catch(() => null))?.isDirectory()) throw new Fail("No existe la carpeta " + where);
        result = await execute(where, item.command, isolated, true, true);
      }
    } catch (error) { result = { output: "La terminal no pudo ejecutarlo: " + error.message, exit_code: 1 }; }
    if (closing) return;
    console.log(clean(result.output).trimEnd());
    say(`${result.exit_code === 0 ? "✔" : "✘"} ${name} (código ${result.exit_code})`);
    await appendFile(path.join(HOME, "comandos.log"), JSON.stringify({ at: new Date().toISOString(), project_id, by: item.author_name, command: item.command, folder: item.folder || undefined, exit_code: result.exit_code }) + "\n", { mode: 0o600 });
    // Un corte de red no debe dejar a la IA esperando para siempre.
    for (let tries = 0; ; tries++) {
      try { await finish(item.id, "terminado", result); return; }
      catch (error) { if (tries >= 5 || !/conexión|respondió|completar/i.test(error.message)) { say("No se pudo entregar el resultado: " + error.message); return; } await new Promise((resolve) => setTimeout(resolve, 2000 * (tries + 1))); }
    }
  }

  say(`Este equipo: ${info}\nUna IA autorizada puede hacer aquí lo mismo que tú: archivos, programas y claves. Autoriza solo a las que uses. Ctrl+C lo cierra todo.`);
  let code = null, fresh = true, last = 0, granted = [], project = null, down = false;
  const seen = new Set(), started = new Set();
  while (!closing) {
    let state;
    const send = code && { code: hash(code) };
    try { state = await ask({ ...send, ...(fresh ? { start: true } : {}), after_id: last, granted: granted.length, wait: send || fresh ? 0 : 15 }); }
    catch (error) {
      if (closing) break;
      if (/sesión|abierto otro servidor|Elige en IceGloo|No existe ese proyecto/i.test(error.message)) { stopAll(); throw error; }
      if (!down) say("Sin conexión. Sigo intentándolo…");
      down = true;
      await new Promise((resolve) => setTimeout(resolve, 3000));
      continue;
    }
    if (down) say("Conexión recuperada.");
    down = false; fresh = false;
    if (send) { say(`\nCódigo para autorizar a una IA: ${code.slice(0, 5)}-${code.slice(5)}\nEscríbeselo en su chat, o pulsa «Permitir todo» en IceGloo cuando pida permiso. Vale una vez.`); code = null; }
    if (state.project !== project) { project = state.project; say(`\nServidor abierto para «${project}».`); }
    for (const name of state.granted) if (!granted.includes(name)) say(`\n★ ${name} ya puede trabajar en este equipo sin preguntar.`);
    for (const name of granted) if (!state.granted.includes(name)) say(`\n${name} ya no tiene vía libre.`);
    granted = state.granted;
    if (state.needs_code) code = newCode();
    for (const item of state.commands) {
      last = Math.max(last, item.id);
      if (!item.decision) { if (!seen.has(item.id)) { seen.add(item.id); console.log(`\n? ${clean(item.author_name)} pide permiso para:\n` + visible(item.command).split("\n").map((line) => "  | " + line).join("\n") + "\n  Dáselo en IceGloo o escríbele el código."); } continue; }
      if (started.has(item.id)) continue;
      // Primero se reclama: así nunca se ejecuta dos veces.
      try { await finish(item.id, item.decision === "aprobado" ? "ejecutando" : "rechazado"); started.add(item.id); }
      catch (error) { if (/ya no está pendiente/.test(error.message)) started.add(item.id); continue; }
      if (item.decision === "aprobado") attend(item).catch((error) => say("Error: " + error.message));
      else say("Rechazado.");
    }
  }
}

async function main([command, ...args]) {
  switch (command) {
    case "login": return login(args.includes("--publicar"));
    case "logout":
      await rm(SESSION, { force: true });
      return say("Sesión borrada de este equipo. Para anular el acceso, revócalo en IceGloo → Conectores.");
    case "list":
      for (const p of await tool("list_projects")) say(`${p.id.slice(0, 8)}  ${p.name}`);
      return;
    case "create": {
      if (!args.length) throw new Fail("Falta el nombre.");
      const made = await tool("create_project", { name: args.join(" ") });
      return say(`Creado. Ahora: icegloo clone ${made.id.slice(0, 8)}`);
    }
    case "clone": return clone(args[0], args[1]);
    case "status": return status();
    case "pull": return pull();
    case "push": return push();
    case "publish": return publish(args.join(" ").trim());
    case "rm": return remove(args[0]);
    case "mv": return move(args[0], args[1]);
    case "apk": return apk(args);
    case "chat": return chat();
    case "terminal": return terminal(args);
    case "servir": return serve(args);
    case "send": {
      if (!args.length) throw new Fail("Falta el mensaje.");
      await tool("send_message", { content: args.join(" ") });
      return say("Enviado.");
    }
    default: say(HELP);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(clean(error instanceof Fail ? error.message : "Error: " + error.message));
  process.exitCode = 1;
});
