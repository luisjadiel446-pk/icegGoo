// Archivos de la Store en R2: firma, límites y limpieza.
import { test } from "node:test";
import assert from "node:assert/strict";
import { signed, r2FromEnv, CAP } from "../supabase/functions/store-files/r2.ts";
import { location, prepare, sweep } from "../supabase/functions/store-files/files.ts";
import { createHash, createHmac } from "node:crypto";

const YO = "00000000-0000-0000-0000-00000000000a", r2 = { account: "cuenta", key: "clave", secret: "secreto", bucket: "icegloo-store" };
const base = ({ fila = null, sobra = null, error = null } = {}) => {
  const llamadas = [];
  return { llamadas, rpc: async (n, a) => { llamadas.push([n, a]); return n === "store_unused" ? { data: sobra, error: null } : { data: null, error }; },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: fila, error: null }) }) }), delete: () => ({ eq: async (_, v) => { llamadas.push(["quitar fila", v]); return { data: null, error: null }; } }) }) };
};
const env = (estado = 204) => { const pedidas = []; return { r2, supabase: "https://s", pedidas, fetch: async (url, o) => { pedidas.push([o.method, new URL(url).pathname]); return new Response(null, { status: estado }); } }; };

test("la firma es la V4 de S3, calculada aparte", async () => {
  const url = new URL(await signed(r2, "PUT", "a/b c.apk", 900, { "Content-Type": "x/y", "If-None-Match": "*" }, {}, new Date("2027-01-02T03:04:05Z")));
  const consulta = url.search.slice(1).replace(/&X-Amz-Signature=.*/, ""), sha = (v) => createHash("sha256").update(v).digest("hex"), mac = (k, v) => createHmac("sha256", k).update(v).digest();
  const pedido = `PUT\n/icegloo-store/a/b%20c.apk\n${consulta}\ncontent-type:x/y\nhost:cuenta.r2.cloudflarestorage.com\nif-none-match:*\n\ncontent-type;host;if-none-match\nUNSIGNED-PAYLOAD`;
  const k = ["20270102", "auto", "s3", "aws4_request"].reduce(mac, "AWS4secreto");
  assert.equal(url.searchParams.get("X-Amz-Signature"), mac(k, `AWS4-HMAC-SHA256\n20270102T030405Z\n20270102/auto/s3/aws4_request\n${sha(pedido)}`).toString("hex"));
  assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "content-type;host;if-none-match");
  assert.doesNotMatch(url.href, /secreto/);
});
test("subir: el servidor elige la ruta, aparta el sitio y fija el tamaño", async () => {
  const db = base(), r = await prepare(db, env(), YO, "apk", 1234);
  assert.match(r.path, new RegExp(`^${YO}/[0-9a-f-]{36}/0\\.apk$`));
  assert.deepEqual(db.llamadas.at(-1), ["store_reserve", { p_user: YO, p_path: r.path, p_size: 1234, p_cap: CAP }]);
  assert.match(new URL(r.url).searchParams.get("X-Amz-SignedHeaders"), /content-length;content-type;host;if-none-match/);
  assert.ok(CAP < 10e9);
});
test("subir: no vale cualquier cosa y el motivo de la base llega a la persona", async () => {
  for (const [tipo, peso] of [["html", 5], ["constructor", 5], ["apk", 0], ["apk", 52428801], ["exe", 1.5], ["exe", "9"]]) await assert.rejects(prepare(base(), env(), YO, tipo, peso), /admiten|50 MB/);
  await assert.rejects(prepare(base({ error: { message: "ICE: La Store está llena" } }), env(), YO, "apk", 9), /^Error: La Store está llena/);
  await assert.rejects(prepare(base(), { ...env(), r2: null }, YO, "apk", 9), /ahora mismo/);
});
test("limpiar: la fila solo se quita si el archivo ya no está", async () => {
  const bien = base({ sobra: ["a/b/0.apk"] }), mal = base({ sobra: ["a/b/0.apk"] }), e = env();
  await sweep(bien, e); await sweep(mal, env(500));
  assert.deepEqual(e.pedidas, [["DELETE", "/icegloo-store/a/b/0.apk"]]);
  assert.ok(bien.llamadas.some(([n]) => n === "quitar fila")); assert.ok(!mal.llamadas.some(([n]) => n === "quitar fila"));
});
test("descargar: R2 si está allí, Supabase si lo subió una versión antigua", async () => {
  const ruta = YO + "/v/0.apk";
  assert.equal(await location(base(), env(), ruta, "Mi app.apk"), `https://s/storage/v1/object/public/store/${ruta}?download=Mi%20app.apk`);
  const url = new URL(await location(base({ fila: { path: ruta } }), env(), ruta, 'Ñu "x"\r\n.apk'));
  assert.equal(url.pathname, "/icegloo-store/" + ruta); assert.equal(url.searchParams.get("response-content-disposition"), `attachment; filename="_u _x___.apk"; filename*=UTF-8''%C3%91u%20_x___.apk`);
  for (const mala of ["../../x", YO + "/../0.apk", "x", YO + "/a/b/c"]) await assert.rejects(location(base(), env(), mala, null), /No existe/);
  assert.equal(r2FromEnv(() => undefined), null);
});
