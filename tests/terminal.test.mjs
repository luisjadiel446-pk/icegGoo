// «icegloo terminal»: solo con --web vale la decisión tomada en la app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile, rm, access } from "node:fs/promises";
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
