/* Panel de administración. Los permisos los comprueba el servidor; esto solo los muestra. */
(() => {
  "use strict";
  const { byId, node, button, edge } = window.IceUI;
  let client = null;
  let tab = "store";
  let run = 0;
  const api = async (body) => (await edge("admin", body)).result;

  const say = (text, error = false) => {
    byId("adminStatus").textContent = text;
    byId("adminStatus").classList.toggle("error", error);
  };

  async function act(body, question, done) {
    if (question && !confirm(question)) return;
    say("Un momento…");
    try { await api(body); await load(); say(done); }
    catch (error) { say(error.message, true); }
  }

  function card(title, detail, ...actions) {
    const element = node("article", "store-card");
    const row = node("div", "row");
    row.append(...actions);
    element.append(node("h3", "", title), node("p", "", detail), row);
    return element;
  }

  const views = {
    store: (rows) => rows.map((item) => card(item.title, `${item.category} · de ${item.owner || "?"}${item.hidden ? " · RETIRADA" : ""}`,
      button(item.hidden ? "Restaurar" : "Retirar", "btn", () => act({ action: "hide", id: item.id, hidden: !item.hidden }, `¿${item.hidden ? "Restaurar" : "Retirar de la Store"} «${item.title}»?`, "Hecho.")),
      button("Borrar", "btn btn--danger", () => act({ action: "delete_item", id: item.id }, `¿Borrar «${item.title}» y sus archivos? No se puede deshacer.`, "Borrada.")))),
    users: (rows) => rows.map((user) => card(user.username || "(sin nombre)", `${user.email}${user.suspended ? " · SUSPENDIDA" : ""}`,
      button("Enviar recuperación", "btn", () => act({ action: "recover", user_id: user.id }, `¿Enviar a ${user.email} un correo para cambiar su clave?`, "Correo enviado.")),
      button("Cambiar correo", "btn", () => {
        const email = prompt(`Correo nuevo para ${user.email}. Comprueba antes que es la misma persona.`)?.trim();
        if (email) act({ action: "change_email", user_id: user.id, email }, `¿Cambiar ${user.email} por ${email}? Quien controle el correo nuevo tendrá la cuenta.`, "Correo cambiado y recuperación enviada.");
      }),
      button("Restablecer perfil", "btn", () => act({ action: "reset_profile", user_id: user.id }, "¿Quitar su nombre y su foto?", "Perfil restablecido.")),
      button(user.suspended ? "Reactivar" : "Suspender", "btn btn--danger", () => act({ action: "suspend", user_id: user.id, suspended: !user.suspended }, `¿${user.suspended ? "Reactivar" : "Suspender"} ${user.email}?`, "Hecho.")))),
    log: (rows) => rows.map((row) => card(`admin${row.slot} · ${row.action}`, `${row.target} · ${new Date(row.created_at).toLocaleString("es")}`)),
  };

  // Los totales son un extra: si fallan, el panel sigue funcionando.
  async function stats() {
    const owner = client;
    const total = await api({ action: "stats" }).catch(() => null);
    if (client !== owner) return;
    byId("adminStats").replaceChildren(...(total ? [["Cuentas", total.users], ["Suspendidas", total.suspended], ["Publicaciones", total.items], ["Retiradas", total.hidden]] : []).map(([label, value]) => {
      const box = node("div", "stat");
      box.append(node("small", "", label), node("strong", "", String(value)));
      return box;
    }));
  }

  async function load() {
    const current = ++run;
    const shown = tab;
    for (const chip of byId("adminTabs").children) chip.classList.toggle("is-active", chip.dataset.tab === shown);
    byId("adminSearch").hidden = shown === "log";
    byId("adminList").replaceChildren();
    say("Cargando…");
    stats();
    try {
      const rows = await api({ action: shown, query: byId("adminSearchInput").value });
      if (current !== run) return;
      byId("adminList").replaceChildren(...views[shown](rows));
      say(rows.length ? "" : "Sin resultados.");
    } catch (error) { if (current === run) say(error.message, true); }
  }

  for (const chip of byId("adminTabs").children) chip.addEventListener("click", () => { tab = chip.dataset.tab; byId("adminSearchInput").value = ""; load(); });
  byId("adminSearch").addEventListener("submit", (event) => { event.preventDefault(); load(); });

  window.IceAdmin = {
    async mount(nextClient, user) {
      client = nextClient;
      const { data } = await client.from("ice_admins").select("slot").eq("user_id", user.id).maybeSingle();
      if (client !== nextClient || !data) return;
      byId("adminNav").hidden = false;
      // Su clave y su correo son fijos.
      byId("emailForm").hidden = byId("passwordForm").hidden = true;
    },
    show(view) { if (view === "admin" && client) load(); },
    reset() {
      run += 1;
      client = null;
      tab = "store";
      byId("adminNav").hidden = true;
      byId("emailForm").hidden = byId("passwordForm").hidden = false;
      byId("adminList").replaceChildren();
      byId("adminStats").replaceChildren();
      byId("adminSearch").reset();
      say("");
    }
  };
})();
