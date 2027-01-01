// npm test
import assert from "node:assert/strict";
import test from "node:test";
import { run } from "../supabase/functions/admin/admin.ts";
const ID = "11111111-1111-4111-8111-111111111111", NOW = 1_800_000_000;
const jwt = (edad) => "x." + Buffer.from(JSON.stringify({ amr: [{ method: "password", timestamp: NOW - edad }] })).toString("base64") + ".x";
function base(item, admin = true) {
  const hecho = [];
  const consulta = (tabla) => {
    let cambio = null; const filtros = {};
    const q = { select: () => q, order: () => q, limit: () => q, eq: (k, v) => { filtros[k] = v; return q; },
      update: (v) => { cambio = v; return q; }, insert: (v) => { hecho.push([tabla, v]); return Promise.resolve({ data: null, error: null }); },
      maybeSingle: async () => ({ data: tabla === "ice_admins" ? (admin ? { slot: 1 } : null) : item, error: null }),
      then: (ok) => { if (cambio) hecho.push([tabla, cambio, filtros]); return Promise.resolve({ data: cambio ? [{ id: ID }] : [item], error: null }).then(ok); } };
    return q;
  };
  return { hecho, from: consulta, auth: { getUser: async () => ({ data: { user: { id: ID } } }) } };
}
const apk = { id: ID, title: "App", category: "apk", review: "pendiente", files: [{ name: "a.apk", path: "x/0.apk" }] };
test("aprueba el APK revisado y lo anota", async () => {
  const db = base(apk);
  await run(db, jwt(10), { action: "review", id: ID, ok: true, path: "x/0.apk" }, NOW);
  assert.equal(db.hecho[0][1].action, "aprobar APK"); assert.equal(db.hecho[1][1].review, "aprobado"); assert.equal(db.hecho[1][2].files, JSON.stringify(apk.files));
});
test("no aprueba un archivo distinto del revisado, ni rechaza sin motivo", async () => {
  await assert.rejects(run(base(apk), jwt(10), { action: "review", id: ID, ok: true, path: "x/otro.apk" }, NOW), /cambió/);
  await assert.rejects(run(base(apk), jwt(10), { action: "review", id: ID, ok: false, path: "x/0.apk" }, NOW), /motivo/);
});
test("solo administración con acceso reciente", async () => {
  await assert.rejects(run(base(apk, false), jwt(10), { action: "export" }, NOW), /No permitido/);
  await assert.rejects(run(base(apk), jwt(50_000), { action: "export" }, NOW), /cierra sesión/);
});
test("administración nunca borra archivos de otra carpeta", async () => {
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
