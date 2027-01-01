// La página pequeña en un navegador de verdad, con el servidor simulado. npm test
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright-core";

const RAIZ = path.resolve(import.meta.dirname, "..");
const TIPOS = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", webp: "image/webp", woff2: "font/woff2" };
const NUBE = "https://uwqmmnlxapcxejtnnhzs.supabase.co";
const ID = "11111111-1111-4111-8111-111111111111";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
// Las mismas cabeceras que admite mcp-oauth: con cualquier otra, el navegador corta la petición.
const CORS_PERMISO = { ...CORS, "access-control-allow-headers": "authorization, content-type, mcp-protocol-version" };
const token = (aal) => "x." + Buffer.from(JSON.stringify({ aal })).toString("base64url") + ".y";
const persona = { id: ID, email: "ana@ejemplo.test", factors: [] };
const conDosPasos = { ...persona, factors: [{ id: "f1", status: "verified", factor_type: "totp" }] };
let servidor, navegador, base;

before(async () => {
  servidor = createServer(async (req, res) => {
    const nombre = new URL(req.url, "http://x").pathname.replace(/^\/icegGoo\//, "") || "index.html";
    if (nombre === "marco") return res.writeHead(200, { "content-type": "text/html" }).end(`<iframe src="./?request=${ID}"></iframe>`);
    try { const datos = await readFile(path.join(RAIZ, nombre)); res.writeHead(200, { "content-type": TIPOS[nombre.split(".").pop()] ?? "text/plain" }).end(datos); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((listo) => servidor.listen(0, "127.0.0.1", listo));
  base = `http://127.0.0.1:${servidor.address().port}/icegGoo/`;
  const local = "/opt/pw-browsers/chromium";
  navegador = await chromium.launch(existsSync(local) ? { executablePath: local } : { channel: "chrome" });
});
after(async () => { await navegador?.close(); servidor?.close(); });

/** Abre la página. «nube» responde por ruta: [estado, cuerpo] o una función. */
async function abrir(enlace, nube = {}) {
  const contexto = await navegador.newContext();
  const pagina = await contexto.newPage();
  const llamadas = [], fallos = [], apps = [];
  pagina.on("pageerror", (e) => fallos.push(e.message));
  pagina.on("console", (m) => { if (m.type() === "error" && /Content Security/.test(m.text())) fallos.push(m.text()); });
  const cdp = await contexto.newCDPSession(pagina);
  await cdp.send("Network.enable"); await cdp.send("Page.enable");
  cdp.on("Page.frameRequestedNavigation", (e) => { if (!e.url.startsWith("http")) apps.push(e.url); });
  await contexto.route("https://api.github.com/**", (r) => r.fulfill({ json: nube.versiones ?? [], headers: CORS }));
  await contexto.route("https://ia.test/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>IA</h1>" }));
  await contexto.route(NUBE + "/**", async (r) => {
    const q = r.request(), url = new URL(q.url());
    const permiso = url.pathname.startsWith("/functions/");
    if (q.method() === "OPTIONS") return r.fulfill({ status: 204, headers: permiso ? CORS_PERMISO : CORS });
    if (permiso) assert.equal(q.headers().apikey, undefined, "mcp-oauth no admite la cabecera apikey");
    const llamada = { metodo: q.method(), ruta: url.pathname, url, cuerpo: q.postData() ? JSON.parse(q.postData()) : null, token: q.headers().authorization };
    llamadas.push(llamada);
    if (url.pathname === "/auth/v1/authorize") return r.fulfill({ status: 302, headers: { location: url.searchParams.get("redirect_to") + (nube.google ?? "?code=codigo-de-google") } });
    const clave = url.pathname.replace("/auth/v1/", "").replace("/functions/v1/mcp-oauth", "").replace("/rest/v1/", "");
    const dicho = nube[clave] ?? [200, {}];
    const [status, json] = typeof dicho === "function" ? dicho(llamada) : dicho;
    return r.fulfill({ status, json, headers: CORS });
  });
  await pagina.goto(base + enlace, { waitUntil: "commit" }); // el salto a la app corta la carga
  return { pagina, llamadas, fallos, apps, titulo: (texto) => pagina.getByRole("heading", { name: texto }).waitFor({ timeout: 5000 }), hizo: (ruta) => llamadas.filter((l) => l.ruta.endsWith(ruta)) };
}
const ENTRADA = { token: ({ cuerpo }) => cuerpo.password === "mala" ? [400, { error_code: "invalid_credentials" }] : [200, { access_token: token("aal1"), user: persona }], "/request": [200, { app: "Mi <b>IA</b>", returns_to: "ia.test" }], "/approve": [200, { redirect: "https://ia.test/vuelta?code=1" }] };
async function entrar({ pagina }, clave = "buena") {
  await pagina.getByLabel("Correo").fill("ana@ejemplo.test"); await pagina.getByLabel("Contraseña", { exact: true }).fill(clave);
  await pagina.getByRole("button", { name: "Entrar", exact: true }).click();
}

const pieza = (version, name, size, huella) => ({ name, size, digest: "sha256:" + huella, browser_download_url: `https://github.com/luisjadiel446-pk/IceGloo-App/releases/download/${version}/${name}` });
// GitHub pone la beta 10 detrás de la 9, y una versión puede salir sin la de Apple.
const VERSIONES = [
  { name: "IceGloo 9", published_at: "2027-01-01T03:00:00Z", assets: [pieza("v9", "IceGloo.apk", 3e6, "viejo"), pieza("v9", "IceGloo.ipa", 7e6, "ccc")] },
  { name: "IceGloo 10", published_at: "2027-01-01T12:00:00Z", assets: [pieza("v10", "IceGloo.apk", 4_200_000, "aaa"), pieza("v10", "IceGloo-Setup.exe", 60_000_000, "bbb")] }
];
test("la portada lleva a la descarga, con las dos versiones y sus datos", async () => {
  const p = await abrir("", { versiones: VERSIONES }); await p.titulo("Descarga IceGloo"); assert.equal(p.pagina.url(), base + "descargar.html");
  await p.pagina.getByText("60 MB").waitFor(); await p.pagina.getByText("Comprobar que").click(); await p.pagina.getByText("bbb").waitFor(); await p.pagina.getByText("IceGloo 10, del 1 de enero de 2027").waitFor();
  for (const [sistema, archivo] of [["Android", "v10/IceGloo.apk"], ["Windows", "v10/IceGloo-Setup.exe"], ["iPhone", "v9/IceGloo.ipa"]])
    assert.equal(await p.pagina.getByRole("link", { name: "Descargar para " + sistema }).getAttribute("href"), "https://github.com/luisjadiel446-pk/IceGloo-App/releases/download/" + archivo);
  for (const width of [320, 768, 1440]) { await p.pagina.setViewportSize({ width, height: 800 }); assert.ok(await p.pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  assert.deepEqual(p.fallos, []);
});
test("sin datos de GitHub la descarga sigue funcionando", async () => {
  const p = await abrir("descargar.html", { versiones: {} }); await p.titulo("Descarga IceGloo"); await p.pagina.getByText("3 MB").waitFor();
  for (const [sistema, archivo] of [["Android", "latest/download/IceGloo.apk"], ["Windows", "latest/download/IceGloo-Setup.exe"]])
    assert.equal(await p.pagina.getByRole("link", { name: "Descargar para " + sistema }).getAttribute("href"), "https://github.com/luisjadiel446-pk/IceGloo-App/releases/" + archivo);
  assert.deepEqual(p.fallos, []);
});

test("el código de Google vuelve a la app y no se queda en la dirección", async () => {
  const p = await abrir("?code=abc-123_XYZ");
  await p.titulo("Vuelve a IceGloo");
  assert.equal(await p.pagina.getByRole("link", { name: "Abrir IceGloo" }).getAttribute("href"), "icegloo://login?code=abc-123_XYZ");
  assert.equal(p.pagina.url(), base); assert.deepEqual(p.apps, ["icegloo://login?code=abc-123_XYZ"]); assert.equal(p.llamadas.length, 0);
});

test("si falla Google se dice cómo entrar", async () => {
  const p = await abrir("?error=server_error&error_code=unexpected_failure");
  await p.titulo("El acceso con Google no funciona ahora"); assert.deepEqual(p.apps, []);
});

test("un acceso cancelado o un código raro no abren la app solos", async () => {
  for (const enlace of ["?error=access_denied&error_description=x", "?code=%3Cscript%3E", "?code=corto"]) {
    const p = await abrir(enlace);
    await p.titulo("No se completó el acceso"); assert.deepEqual(p.apps, []);
  }
});

test("los correos de confirmación dicen qué pasó y cierran la sesión que traen", async () => {
  for (const [tipo, titulo] of [["signup", "Correo confirmado"], ["email_change", "Correo cambiado"], ["magiclink", "Listo"]]) {
    const p = await abrir(`#access_token=${token("aal1")}&refresh_token=r&type=${tipo}`);
    await p.titulo(titulo); assert.equal(p.pagina.url(), base); assert.equal(p.hizo("/logout").length, 1);
  }
  await (await abrir("#message=Confirmation+link+accepted")).titulo("Falta un paso");
  await (await abrir("#error=access_denied&error_code=otp_expired&error_description=x&sb=")).titulo("El enlace ya no sirve");
});

test("cambia la contraseña desde el correo", async () => {
  const p = await abrir(`#access_token=${token("aal1")}&type=recovery`, { user: [200, persona] });
  await p.titulo("Contraseña nueva"); await p.pagina.getByText(persona.email).waitFor();
  const guardar = () => p.pagina.getByRole("button", { name: "Guardar" }).click();
  await p.pagina.getByLabel("Contraseña nueva").fill("una-clave-larga"); await p.pagina.getByLabel("Repítela").fill("otra-clave-larga"); await guardar();
  await p.pagina.getByText("no son iguales").waitFor(); assert.ok(!p.llamadas.some((l) => l.metodo === "PUT"));
  await p.pagina.getByLabel("Repítela").fill("una-clave-larga"); await guardar();
  await p.titulo("Contraseña cambiada");
  assert.deepEqual(p.llamadas.find((l) => l.metodo === "PUT").cuerpo, { password: "una-clave-larga" }); assert.equal(p.hizo("/logout").length, 1);
});

test("con dos pasos pide el código antes de cambiar la contraseña", async () => {
  const p = await abrir(`#access_token=${token("aal1")}&type=recovery`, { user: [200, conDosPasos], "factors/f1/challenge": [200, { id: "r1" }],
    "factors/f1/verify": ({ cuerpo }) => cuerpo.code === "123456" ? [200, { access_token: token("aal2"), user: conDosPasos }] : [422, { error_code: "mfa_verification_failed" }] });
  await p.titulo("Código de verificación");
  await p.pagina.getByLabel("Código").fill("000000"); await p.pagina.getByRole("button", { name: "Comprobar" }).click();
  await p.pagina.getByText("Ese código no es válido").waitFor();
  await p.pagina.getByLabel("Código").fill("123 456"); await p.pagina.getByRole("button", { name: "Comprobar" }).click();
  await p.titulo("Contraseña nueva");
  await p.pagina.getByLabel("Contraseña nueva").fill("una-clave-larga"); await p.pagina.getByLabel("Repítela").fill("una-clave-larga"); await p.pagina.getByRole("button", { name: "Guardar" }).click();
  await p.titulo("Contraseña cambiada"); assert.equal(p.llamadas.find((l) => l.metodo === "PUT").token, "Bearer " + token("aal2"));
});

test("da permiso a una IA con correo, sin publicar salvo que se marque", async () => {
  const p = await abrir("oauth.html?request=" + ID, ENTRADA);
  await p.titulo("Entra para continuar");
  await entrar(p, "mala"); await p.pagina.getByText("no coinciden").waitFor();
  await entrar(p); await p.titulo("«Mi <b>IA</b>» quiere acceder a tu IceGloo"); await p.pagina.getByText("ia.test").waitFor();
  await p.pagina.getByRole("button", { name: "Permitir" }).click(); await p.pagina.waitForURL("https://ia.test/**");
  assert.deepEqual(p.hizo("/approve")[0].cuerpo, { request: ID, allow: true, can_write: true, can_publish: false }); assert.equal(p.hizo("/logout").length, 1); assert.deepEqual(p.fallos, []);
});

test("se puede cancelar, cambiar de cuenta y entrar como administración", async () => {
  const p = await abrir("?request=" + ID, ENTRADA);
  await p.pagina.getByLabel("Correo").fill("Admin1"); await p.pagina.getByLabel("Contraseña", { exact: true }).fill("x"); await p.pagina.getByRole("button", { name: "Entrar", exact: true }).click();
  await p.pagina.getByRole("button", { name: "Usar otra cuenta" }).click(); await p.titulo("Entra para continuar");
  assert.equal(p.hizo("/token")[0].cuerpo.email, "admin1@admin.icegloo.invalid"); assert.equal(await p.pagina.getByLabel("Contraseña", { exact: true }).inputValue(), "");
  await entrar(p); await p.pagina.getByRole("button", { name: "Cancelar" }).click(); await p.pagina.waitForURL("https://ia.test/**");
  assert.equal(p.hizo("/approve")[0].cuerpo.allow, false);
});

test("da permiso a una IA entrando con Google: ese código es de la página, no de la app", async () => {
  const p = await abrir("?request=" + ID, ENTRADA);
  await p.pagina.getByRole("button", { name: "Entrar con Google" }).click(); await p.titulo(/quiere acceder/);
  const ida = p.hizo("/authorize")[0].url.searchParams, vuelta = p.hizo("/token")[0].cuerpo;
  assert.equal(ida.get("redirect_to"), base); assert.equal(vuelta.auth_code, "codigo-de-google");
  assert.equal(createHash("sha256").update(vuelta.code_verifier).digest("base64url"), ida.get("code_challenge"));
  assert.deepEqual(p.apps, []); assert.equal(p.pagina.url(), base + "?request=" + ID);
  assert.equal(await p.pagina.evaluate(() => sessionStorage.length + localStorage.length), 0);
  const no = await abrir("?request=" + ID, { ...ENTRADA, google: "?error=access_denied" });
  await no.pagina.getByRole("button", { name: "Entrar con Google" }).click(); await no.pagina.getByText("No se completó el acceso con Google").waitFor();
});

test("con dos pasos no enseña el permiso hasta tener el código", async () => {
  const p = await abrir("?request=" + ID, { ...ENTRADA, token: [200, { access_token: token("aal1"), user: conDosPasos }], "factors/f1/challenge": [200, { id: "r1" }], "factors/f1/verify": [200, { access_token: token("aal2"), user: conDosPasos }] });
  await entrar(p); await p.titulo("Código de verificación"); assert.equal(p.hizo("/request").length, 0);
  await p.pagina.getByLabel("Código").fill("123456"); await p.pagina.getByRole("button", { name: "Comprobar" }).click(); await p.titulo(/quiere acceder/);
  assert.equal(p.hizo("/request")[0].token, "Bearer " + token("aal2"));
});

test("una solicitud caducada o mal escrita se explica", async () => {
  await (await abrir("?request=otra")).titulo("Falta la solicitud");
  const p = await abrir("?request=" + ID, { ...ENTRADA, "/request": [404, { error: "invalid_request" }] });
  await entrar(p); await p.titulo("Esta solicitud ya no sirve");
});

test("una ficha compartida se ve y se abre en la app", async () => {
  const p = await abrir("#app=" + ID, { store_items: [200, [{ title: "Clic de Hielo", description: "<img src=x onerror=alert(1)>", images: [] }]] });
  await p.titulo("Clic de Hielo"); await p.pagina.getByText("<img src=x").waitFor();
  assert.equal(await p.pagina.getByRole("link", { name: "Abrir en IceGloo" }).getAttribute("href"), "icegloo://app?id=" + ID); assert.deepEqual(p.apps, []);
  await (await abrir("#app=" + ID, { store_items: [200, []] })).titulo("No está en la Store");
});

test("avisa de lo que alcanza la terminal, y solo con ella", async () => {
  const aviso = (p) => p.pagina.getByText("Es la terminal de IceGloo");
  let p = await abrir("?request=" + ID, ENTRADA); await entrar(p); await p.titulo(/quiere acceder/); assert.equal(await aviso(p).isVisible(), false);
  p = await abrir("?request=" + ID, { ...ENTRADA, "/request": [200, { app: "IceGloo terminal", returns_to: "127.0.0.1", terminal: true }] }); await entrar(p); await aviso(p).waitFor();
});

test("no vuelve a una dirección peligrosa aunque lo diga el servidor", async () => {
  for (const redirect of ["javascript:alert(1)", "http://malo.test/", "data:text/html,x", "intent://x"]) {
    const p = await abrir("?request=" + ID, { ...ENTRADA, "/approve": [200, { redirect }] });
    await entrar(p); await p.pagina.getByRole("button", { name: "Cancelar" }).click();
    await p.pagina.getByText("no es segura").waitFor({ timeout: 5000 }); assert.ok(p.pagina.url().startsWith(base), redirect);
  }
});

test("no funciona dentro de otra web", async () => {
  const p = await abrir("marco?request=" + ID);
  await p.pagina.frameLocator("iframe").getByText("No funciona dentro de otra web").waitFor();
});

test("retira lo que la versión web dejó en el navegador", async () => {
  const contexto = await navegador.newContext(); const pagina = await contexto.newPage();
  await pagina.goto(base + "?request=x");
  await pagina.evaluate(async () => {
    localStorage.setItem("icegloo-auth-session", "{}"); localStorage.setItem("otra", "1");
    await caches.open("icegloo-shell-2.0.0"); await caches.open("de-otro"); await navigator.serviceWorker.register("./sw.js");
  });
  const queda = () => pagina.evaluate(async () => (await caches.keys()).includes("icegloo-shell-2.0.0") || (await navigator.serviceWorker.getRegistrations()).length > 0);
  for (let i = 0; i < 50 && await queda(); i += 1) await pagina.waitForTimeout(100);
  assert.equal(await queda(), false);
  await pagina.reload();
  assert.deepEqual(await pagina.evaluate(async () => [Object.keys(localStorage), await caches.keys()]), [["otra"], ["de-otro"]]);
  await contexto.close();
});

test("cabe en un móvil pequeño y todo se puede pulsar", async () => {
  const p = await abrir("?request=" + ID, ENTRADA);
  await p.pagina.setViewportSize({ width: 320, height: 568 }); await entrar(p); await p.titulo(/quiere acceder/);
  assert.ok(await p.pagina.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const boton of await p.pagina.getByRole("button").all()) assert.ok((await boton.boundingBox()).height >= 44);
});

test("no hay claves secretas en el código público", async () => {
  for (const archivo of ["pagina.js", "index.html", "oauth.js", "descargar.js", "logo.js"]) assert.ok(!/sb_secret_|service_role["']?\s*[:=]\s*["']/.test(await readFile(path.join(RAIZ, archivo), "utf8")), archivo);
});
