// «icegloo terminal»: solo con --web vale la decisión tomada en la app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, writeFile, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

async function session(args, decision) {
  const dir = await mkdtemp(path.join(tmpdir(), "icegloo-"));
  const home = path.join(dir, "casa"), project = path.join(dir, "proyecto");
  await mkdir(home); await mkdir(project);
  const seen = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const { params } = JSON.parse(body);
    let result = {};
    if (params.name === "terminal_poll") result = seen.length ? [] : [{ id: 1, author_name: "IA", command: "echo hola > creado.txt", decision }];
    if (params.name === "terminal_finish") seen.push(params.arguments.status);
    if (params.name === "read_project") result = { id: "p", name: "P", files: [] };
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ result: { content: [{ text: JSON.stringify(result) }] } }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const cli = path.resolve(import.meta.dirname, "../cli/icegloo.mjs");
  await writeFile(path.join(project, ".icegloo.json"), JSON.stringify({ project_id: "p", name: "P", files: {} }));
  await writeFile(path.join(home, "session.json"), JSON.stringify({ token: "t", expires: Date.now() + 1e6 }));
  const child = spawn(process.execPath, [cli, "terminal", ...args], { cwd: project, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, ICEGLOO_HOME: home, ICEGLOO_MCP: `http://127.0.0.1:${server.address().port}`, ICEGLOO_TERMINAL_TEST: "1", ICEGLOO_POLL: "50" } });
  let output = "";
  child.stdout.on("data", (text) => { output += text; });
  child.stderr.on("data", (text) => { output += text; });
  for (let i = 0; i < 60 && !["terminado", "rechazado"].includes(seen.at(-1)); i++) await new Promise((done) => setTimeout(done, 50));
  const created = await access(path.join(project, "creado.txt")).then(() => true, () => false);
  const ended = new Promise((done) => child.once("exit", done));
  child.kill("SIGINT");
  await ended;
  server.close();
  await rm(dir, { recursive: true, force: true });
  return { seen, created, output };
}

test("con --web, aprobar en la app ejecuta el comando", async () => {
  const { seen, created, output } = await session(["--web"], "aprobado");
  assert.deepEqual(seen, ["ejecutando", "terminado"], output);
  assert.ok(created);
});
test("con --web, rechazar en la app no ejecuta nada", async () => {
  const { seen, created } = await session(["--web"], "rechazado");
  assert.deepEqual(seen, ["rechazado"]);
  assert.ok(!created);
});
test("sin --web se ignora lo que diga la app", async () => {
  const { seen, created } = await session([], "aprobado");
  assert.deepEqual(seen, []);
  assert.ok(!created);
});

// «icegloo servir»: solo ejecuta lo que el servidor da por autorizado.
test("servir ejecuta lo autorizado en cualquier carpeta, varios a la vez, y avisa al cerrar", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "icegloo-"));
  const home = path.join(dir, "casa"), here = path.join(dir, "aqui"), other = path.join(dir, "otra carpeta");
  for (const folder of [home, here, other]) await mkdir(folder);
  const polls = [], done = new Map(), claimed = [];
  const queue = [
    { id: 1, author_name: "A", command: "sleep 1; echo lento", folder: "", decision: "aprobado" },
    { id: 2, author_name: "B", command: "pwd; exit 3", folder: "../otra carpeta", decision: "aprobado" },
    { id: 3, author_name: "C", command: "echo no > prohibido.txt", folder: "", decision: null },
    ...(process.platform !== "win32" ? [] : [
      { id: 5, author_name: "A", command: "Write-Output 'añó €'; cmd /c exit 7", folder: "", decision: "aprobado" },
      { id: 6, author_name: "A", command: "Write-Output antes; throw 'roto'", folder: "", decision: "aprobado" },
      { id: 7, author_name: "A", command: "Get-Item no-existe", folder: "", decision: "aprobado" },
      { id: 8, author_name: "A", command: "if (1) {", folder: "", decision: "aprobado" },
    ]),
    { id: 4, author_name: "A", command: "echo x", folder: "no-existe", decision: "aprobado" },
  ];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const { name, arguments: args } = JSON.parse(body).params;
    let result = { ok: true };
    if (name === "terminal_poll") {
      polls.push(args);
      await new Promise((end) => setTimeout(end, 50));
      result = { project: "P", commands: queue.filter((item) => !claimed.includes(item.id)), granted: ["A", "B"], needs_code: !polls.some((poll) => poll.code) };
    }
    if (name === "terminal_finish") { if (args.status === "ejecutando") claimed.push(args.command_id); else done.set(args.command_id, args); }
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ result: { content: [{ text: JSON.stringify(result) }] } }));
  });
  await new Promise((end) => server.listen(0, "127.0.0.1", end));
  await writeFile(path.join(home, "session.json"), JSON.stringify({ token: "t", expires: Date.now() + 1e6 }));
  const child = spawn(process.execPath, [path.resolve(import.meta.dirname, "../cli/icegloo.mjs"), "servir"], { cwd: here, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ICEGLOO_HOME: home, ICEGLOO_MCP: `http://127.0.0.1:${server.address().port}` } });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => { output += text; });
  for (let i = 0; i < 600 && done.size < queue.length - 1; i++) await new Promise((end) => setTimeout(end, 50));
  const ended = new Promise((end) => child.once("exit", end));
  child.kill("SIGINT"); await ended; server.close();
  const left = await readdir(here);
  await rm(dir, { recursive: true, force: true });
  assert.equal(done.size, queue.length - 1, output);
  if (process.platform === "win32") {
    assert.match(done.get(5).output, /añó €/); assert.equal(done.get(5).exit_code, 7);
    assert.match(done.get(6).output, /antes[\s\S]*roto/);
    for (const id of [6, 7, 8]) assert.equal(done.get(id).exit_code, 1, done.get(id).output);
  } else assert.equal([...done.keys()].at(-1), 1, "el lento no frena a los demás");
  assert.match(done.get(2).output, /otra carpeta/); assert.equal(done.get(2).exit_code, 3);
  assert.match(done.get(1).output, /lento/); assert.equal(done.get(4).exit_code, 1);
  assert.deepEqual(left, [], "sin permiso no se ejecuta ni quedan restos");
  const code = output.match(/IA: (\w{5})-(\w{5})/);
  assert.equal(polls.find((poll) => poll.code).code, createHash("sha256").update(code[1] + code[2]).digest("hex"));
  assert.ok(polls[0].start && !("project_id" in polls[0]));
  // En Windows, kill() termina el proceso sin darle tiempo a despedirse; Ctrl+C sí se lo da.
  if (process.platform !== "win32") assert.equal(polls.at(-1).close, true);
});
