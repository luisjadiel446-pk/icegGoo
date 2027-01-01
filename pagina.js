/* Lo poco que IceGloo necesita de un navegador: volver de Google a la app, abrir los enlaces de los correos,
   dar permiso a una IA y enseñar una ficha compartida de la Store. Aquí no se guarda ninguna sesión. */
(() => {
  "use strict";
  // Clave pública («publishable»): los permisos los aplica la base de datos.
  const SERVIDOR = "https://uwqmmnlxapcxejtnnhzs.supabase.co";
  const CLAVE = "sb_publishable_4kSjmVRyLvesfJo_gkLVtQ_Dy0dbG72";
  const AQUI = new URL("./", location.href).href;
  const PENDIENTE = "icegloo-permiso";
  const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const $ = (id) => document.getElementById(id);
  let sesion = null; // solo en memoria: { token, usuario }

  // ---- Pantallas ----
  const PANTALLAS = ["inicio", "cargando", "volver", "mensaje", "ficha", "entrar", "codigo", "clave", "permiso"];
  function ver(pantalla) {
    for (const id of PANTALLAS) $(id).hidden = id !== pantalla;
    $(pantalla).querySelector("input:not([type=checkbox])")?.focus();
    $("descargar").hidden = pantalla !== "inicio" && pantalla !== "ficha";
    $("descargar").classList.toggle("borde", pantalla === "ficha");
  }
  function decir(titulo, texto, enlace) {
    $("mensajeTitulo").textContent = titulo;
    $("mensajeTexto").textContent = texto;
    $("mensajeEnlace").hidden = !enlace;
    if (enlace) { $("mensajeEnlace").textContent = enlace[0]; $("mensajeEnlace").href = enlace[1]; }
    ver("mensaje");
  }
  const avisar = (formulario, texto) => { $(formulario).querySelector(".aviso").textContent = texto; };
  /** Hace algo con los botones apagados y enseña el fallo en el mismo formulario. */
  async function hacer(formulario, accion) {
    const botones = [...$(formulario).querySelectorAll("button")];
    avisar(formulario, "");
    for (const boton of botones) boton.disabled = true;
    try { await accion(); } catch (error) { avisar(formulario, explicar(error)); } finally { for (const boton of botones) boton.disabled = false; }
  }
  const alEnviar = (formulario, accion) => $(formulario).addEventListener("submit", (evento) => { evento.preventDefault(); hacer(formulario, accion); });

  // ---- Servidor ----
  async function pedir(ruta, { metodo, cuerpo, token } = {}) {
    const respuesta = await fetch(SERVIDOR + ruta, {
      method: metodo ?? (cuerpo ? "POST" : "GET"),
      headers: { ...(!ruta.startsWith("/functions/") && { apikey: CLAVE }), ...(token && { Authorization: "Bearer " + token }), ...(cuerpo && { "Content-Type": "application/json" }) },
      body: cuerpo && JSON.stringify(cuerpo)
    });
    const datos = await respuesta.json().catch(() => null);
    if (!respuesta.ok) throw Object.assign(new Error(datos?.error_description || datos?.msg || ""), { estado: respuesta.status, codigo: datos?.error_code || datos?.error });
    return datos;
  }
  const ERRORES = {
    invalid_credentials: "El correo o la contraseña no coinciden.",
    email_not_confirmed: "Confirma tu correo antes de entrar.",
    user_banned: "Esta cuenta está suspendida.",
    mfa_verification_failed: "Ese código no es válido. Espera al siguiente y prueba otra vez.",
    same_password: "Esa ya es tu contraseña. Escribe una distinta.",
    weak_password: "Esa contraseña es fácil de adivinar. Prueba con otra más larga."
  };
  function explicar(error) {
    if (error instanceof TypeError) return "No hay conexión. Inténtalo de nuevo.";
    if (error.propio) return error.message;
    if (error.estado === 429) return "Demasiados intentos. Espera un poco.";
    return ERRORES[error.codigo] ?? "No se pudo completar. Inténtalo de nuevo.";
  }
  const fallo = (texto) => Object.assign(new Error(texto), { propio: true });

  // ---- Sesión ----
  const poner = (datos) => { sesion = { token: datos.access_token, usuario: datos.user }; };
  async function cerrar() {
    const token = sesion?.token;
    sesion = null;
    if (token) await pedir("/auth/v1/logout?scope=local", { metodo: "POST", token }).catch(() => {});
  }
  const dosPasosHechos = () => { try { return JSON.parse(atob(sesion.token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal === "aal2"; } catch { return false; } };
  const factor = () => sesion.usuario.factors?.find((f) => f.status === "verified" && f.factor_type === "totp");
  /** Sigue con «luego»; antes pide el código a quien tenga dos pasos. */
  let despues = null;
  function conCodigo(luego) {
    if (!factor() || dosPasosHechos()) return luego();
    despues = luego;
    $("cifras").value = "";
    avisar("codigo", "");
    ver("codigo");
  }
  alEnviar("codigo", async () => {
    const ruta = `/auth/v1/factors/${factor().id}`;
    const reto = await pedir(ruta + "/challenge", { metodo: "POST", token: sesion.token });
    const datos = await pedir(ruta + "/verify", { token: sesion.token, cuerpo: { challenge_id: reto.id, code: $("cifras").value.replace(/\s/g, "") } });
    poner({ ...datos, user: datos.user ?? sesion.usuario });
    await despues();
  });

  // ---- Permiso para una IA ----
  let solicitud = null;
  function pedirEntrada(aviso = "") {
    $("contrasena").value = "";
    avisar("entrar", aviso);
    ver("entrar");
  }
  alEnviar("entrar", async () => {
    // Las cuentas de administración entran con su identificador: admin1 … admin8.
    let correo = $("correo").value.trim();
    if (/^admin[1-8]$/i.test(correo)) correo = correo.toLowerCase() + "@admin.icegloo.invalid";
    poner(await pedir("/auth/v1/token?grant_type=password", { cuerpo: { email: correo, password: $("contrasena").value } }));
    $("contrasena").value = "";
    await conCodigo(ensenarPermiso);
  });
  const base64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  $("google").addEventListener("click", () => hacer("entrar", async () => {
    const secreto = base64url(crypto.getRandomValues(new Uint8Array(48)));
    const reto = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secreto))));
    try { sessionStorage.setItem(PENDIENTE, JSON.stringify({ solicitud, secreto })); } catch { throw fallo("Tu navegador no deja usar Google aquí. Entra con tu correo."); }
    location.href = `${SERVIDOR}/auth/v1/authorize?` + new URLSearchParams({ provider: "google", redirect_to: AQUI, code_challenge: reto, code_challenge_method: "s256", prompt: "select_account" });
  }));
  /** Lo que se dejó a medias en esta pestaña al ir a Google. Se usa una sola vez. */
  function tomarPendiente() {
    try {
      const datos = JSON.parse(sessionStorage.getItem(PENDIENTE));
      sessionStorage.removeItem(PENDIENTE);
      return UUID.test(datos?.solicitud) && datos.secreto ? datos : null;
    } catch { return null; }
  }
  async function volverDeGoogle(pendiente, codigo) {
    solicitud = pendiente.solicitud;
    history.replaceState(null, "", AQUI + "?request=" + solicitud);
    if (!codigo) return pedirEntrada("No se completó el acceso con Google.");
    try {
      poner(await pedir("/auth/v1/token?grant_type=pkce", { cuerpo: { auth_code: codigo, code_verifier: pendiente.secreto } }));
      await conCodigo(ensenarPermiso);
    } catch (error) { pedirEntrada(explicar(error)); }
  }
  const conPermiso = (ruta, cuerpo) => pedir("/functions/v1/mcp-oauth" + ruta, { token: sesion.token, cuerpo });
  async function ensenarPermiso() {
    try {
      const datos = await conPermiso("/request?id=" + solicitud);
      $("permisoTitulo").textContent = `«${datos.app}» quiere acceder a tu IceGloo`;
      $("permisoCuenta").textContent = sesion.usuario.email;
      $("permisoVuelta").textContent = datos.returns_to;
      // La terminal alcanza todos los proyectos; una IA, solo el que elijas.
      $("permisoTerminal").hidden = datos.terminal !== true;
      avisar("permiso", "");
      ver("permiso");
    } catch (error) {
      if (error.estado !== 404) throw error;
      await cerrar();
      decir("Esta solicitud ya no sirve", "Caducó o ya se usó. Vuelve a conectar IceGloo desde tu IA.");
    }
  }
  /** Una web segura, este mismo equipo o el enlace propio de una app. */
  function vuelveBien(destino) {
    try {
      const url = new URL(destino);
      if (url.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      return !/^(javascript|data|file|vbscript|blob|about|intent|content|view-source|filesystem|icegloo):$/.test(url.protocol);
    } catch { return false; }
  }
  async function responder(permitir) {
    let datos;
    try { datos = await conPermiso("/approve", { request: solicitud, allow: permitir, can_write: $("escribir").checked, can_publish: $("publicar").checked }); }
    catch (error) { throw error.estado === 404 || error.estado === 409 ? fallo("La solicitud caducó o ya se usó. Vuelve a conectar desde tu IA.") : error; }
    await cerrar();
    if (!vuelveBien(datos.redirect)) throw fallo("La app pidió volver a una dirección que no es segura.");
    decir(permitir ? "Acceso concedido" : "Acceso cancelado", "Volviendo a tu IA… Si no se abre sola, pulsa el botón.", ["Volver a tu IA", datos.redirect]);
    location.href = datos.redirect;
  }
  alEnviar("permiso", () => responder(true));
  $("negar").addEventListener("click", () => hacer("permiso", () => responder(false)));
  $("otra").addEventListener("click", () => hacer("permiso", async () => { await cerrar(); $("correo").value = ""; pedirEntrada(); }));

  // ---- Enlaces de los correos ----
  const CONFIRMADO = {
    signup: ["Correo confirmado", "Tu cuenta está lista. Abre IceGloo y entra."],
    email_change: ["Correo cambiado", "Desde ahora entras en IceGloo con tu correo nuevo."]
  };
  async function deUnCorreo(token, tipo) {
    sesion = { token, usuario: null };
    if (tipo !== "recovery") {
      await cerrar();
      return decir(...(CONFIRMADO[tipo] ?? ["Listo", "Ya puedes volver a IceGloo."]));
    }
    try { sesion.usuario = await pedir("/auth/v1/user", { token }); }
    catch (error) { sesion = null; return decir(...(error instanceof TypeError ? ["No hay conexión", "Vuelve a abrir el enlace del correo cuando tengas internet."] : CADUCADO)); }
    $("claveCuenta").textContent = sesion.usuario.email;
    await conCodigo(() => ver("clave"));
  }
  alEnviar("clave", async () => {
    const nueva = $("nueva").value;
    if (nueva !== $("repetida").value) throw fallo("Las dos contraseñas no son iguales.");
    try { await pedir("/auth/v1/user", { metodo: "PUT", token: sesion.token, cuerpo: { password: nueva } }); }
    catch (error) { throw error.estado === 401 || error.estado === 403 ? fallo("El enlace caducó. Pide otro desde la app.") : error; }
    $("nueva").value = $("repetida").value = "";
    await cerrar();
    decir("Contraseña cambiada", "Abre IceGloo y entra con la nueva.");
  });
  const CADUCADO = ["El enlace ya no sirve", "Caducó o ya se usó. Pide otro desde la app."];

  // ---- Ficha de la Store ----
  async function ensenarFicha(id) {
    ver("cargando");
    try {
      const [ficha] = await pedir(`/rest/v1/store_items?select=title,description,images&review=eq.aprobado&id=eq.${id}`);
      if (!ficha) return decir("No está en la Store", "Puede que su autor la haya retirado.");
      document.title = ficha.title + " — IceGloo";
      $("fichaTitulo").textContent = ficha.title;
      $("fichaTexto").textContent = ficha.description ?? "";
      // La ruta la escribe quien publica: solo vale dentro de su carpeta.
      const imagen = [ficha.images?.[0]].find((ruta) => /^[0-9a-f-]{36}\/[\w-]{1,64}\/[A-Za-z0-9][\w.-]{0,80}$/.test(ruta ?? ""));
      $("fichaImagen").hidden = !imagen;
      if (imagen) $("fichaImagen").src = `${SERVIDOR}/storage/v1/object/public/store/` + imagen.split("/").map(encodeURIComponent).join("/");
      $("fichaEnlace").href = "icegloo://app?id=" + id;
      ver("ficha");
    } catch (error) { decir("No se pudo abrir", explicar(error)); }
  }

  // ---- Qué enlace se ha abierto ----
  function abrir() {
    // Nunca dentro de un marco: otra web podría hacerte pulsar «Permitir» sin verlo.
    if (window.top !== window.self) return decir("Abre esta página directamente", "No funciona dentro de otra web.");
    const busca = new URLSearchParams(location.search);
    const trozo = new URLSearchParams(location.hash.slice(1));
    const dato = (nombre) => trozo.get(nombre) ?? busca.get(nombre);
    const codigo = busca.get("code"), token = trozo.get("access_token"), ficha = trozo.get("app"), pedida = busca.get("request");
    // Los códigos y las sesiones no se quedan en la dirección ni en el historial.
    if (codigo || token || dato("error") || trozo.has("message")) {
      history.replaceState(null, "", AQUI);
      const pendiente = tomarPendiente();
      if (token) { ver("cargando"); return deUnCorreo(token, trozo.get("type")); }
      if (trozo.has("message")) return decir("Falta un paso", "Abre también el enlace que enviamos a tu otro correo.");
      if (pendiente) { ver("cargando"); return volverDeGoogle(pendiente, codigo); }
      if (dato("error_code") === "otp_expired") return decir(...CADUCADO);
      if (dato("error") === "server_error") return decir("El acceso con Google no funciona ahora", "Vuelve a IceGloo y entra con tu correo. Si nunca pusiste contraseña, créala con «¿La olvidaste?».", ["Volver a IceGloo", "icegloo://login?error=server_error"]);
      if (!/^[\w-]{8,256}$/.test(codigo ?? "")) return decir("No se completó el acceso", "Vuelve a IceGloo e inténtalo otra vez.", ["Volver a IceGloo", "icegloo://login?error=access_denied"]);
      // El código lo pidió una app y solo ella puede usarlo.
      $("volverEnlace").href = "icegloo://login?code=" + codigo;
      ver("volver");
      location.href = $("volverEnlace").href;
      return;
    }
    if (pedida !== null) {
      if (!UUID.test(pedida)) return decir("Falta la solicitud", "Abre esta página desde tu IA al añadir el conector.");
      solicitud = pedida;
      return pedirEntrada();
    }
    if (UUID.test(ficha ?? "")) return ensenarFicha(ficha);
    // Sin nada que resolver, la portada es la página de descarga.
    ver("inicio");
    if (!location.hash) location.replace("descargar.html");
  }
  window.addEventListener("hashchange", abrir);

  // Restos de la versión web: su sesión y los archivos que guardaba.
  try { for (const caja of [localStorage, sessionStorage]) caja.removeItem("icegloo-auth-session"); } catch { /* Sin permiso para guardar tampoco hay nada que quitar. */ }
  navigator.serviceWorker?.getRegistrations().then((todos) => todos.forEach((uno) => { if (uno.scope === AQUI) uno.update().catch(() => {}); })).catch(() => {});

  abrir();
})();
