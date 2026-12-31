/* Página de permiso: aquí se inicia sesión y se aprueba el acceso de una IA. */
(async () => {
  "use strict";
  const byId = (id) => document.getElementById(id);
  const API = window.ICEGLOO_CONFIG.supabaseUrl + "/functions/v1/mcp-oauth";
  const PENDING = "icegloo-oauth-request";
  const show = (message) => { byId("status").textContent = message; };
  // Nunca dentro de un marco: otra web podría hacerte pulsar "Permitir" sin verlo.
  if (window.top !== window.self) { show("Abre esta página directamente."); return; }
  const id = new URLSearchParams(location.search).get("request") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) { show("Abre esta página desde tu IA al añadir el conector."); return; }

  const client = window.supabase.createClient(window.ICEGLOO_CONFIG.supabaseUrl, window.ICEGLOO_CONFIG.supabasePublishableKey, {
    auth: { storageKey: "icegloo-auth-session", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  function askLogin() {
    sessionStorage.setItem(PENDING, id);
    byId("form").hidden = true;
    byId("login").hidden = false;
    show("Inicia sesión para continuar.");
  }

  const { data } = await client.auth.getSession();
  const session = data.session;
  if (!session) { askLogin(); return; }

  async function api(path, body) {
    const response = await fetch(API + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + session.access_token, ...(body && { "Content-Type": "application/json" }) },
      body: body && JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error_description || "No se pudo completar."), { status: response.status });
    return result;
  }

  async function answer(allow) {
    const buttons = byId("form").querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const result = await api("/approve", { request: id, allow, can_write: byId("write").checked, can_publish: byId("publish").checked });
      byId("form").hidden = true;
      show(allow ? "Acceso concedido. Volviendo a tu IA…" : "Acceso cancelado.");
      location.href = result.redirect;
    } catch (error) {
      show(error.message);
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  byId("form").addEventListener("submit", (event) => { event.preventDefault(); answer(true); });
  byId("deny").addEventListener("click", () => answer(false));
  byId("switch").addEventListener("click", async () => { await client.auth.signOut({ scope: "local" }); askLogin(); });

  try {
    const info = await api("/request?id=" + id);
    byId("title").textContent = `"${info.app}" quiere acceder a tu IceGloo`;
    byId("account").textContent = session.user.email;
    byId("returns").textContent = info.returns_to;
    byId("form").hidden = false;
    show("");
  } catch (error) {
    if (error.status === 401) askLogin();
    else show(error instanceof TypeError ? "No hay conexión con el servidor." : error.message);
  }
})();
