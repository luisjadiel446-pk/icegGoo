/* Terminal Termux: ver y aprobar desde la app los comandos que piden las IA. */
(() => {
  "use strict";
  const { byId, node, button } = window.IceUI;
  const STATUS = { ejecutando: "ejecutando…", rechazado: "rechazado", caducado: "caducó sin respuesta", pendiente: "esperando" };
  const PERIOD = 4000;
  let active = false;
  let timer = null;
  let run = 0;
  let shown = ""; // para no redibujar los botones mientras se van a pulsar

  const client = () => window.iceClient;
  // Los caracteres invisibles pueden disfrazar un comando: se muestran.
  const visible = (text) => String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (char) => char === "\n" ? char : `\\u{${char.codePointAt(0).toString(16)}}`);

  async function decide(id, ok) {
    const { data, error } = await client().rpc("terminal_decide", { p_id: id, p_ok: ok });
    if (error || !data) window.alert(error ? "No hay conexión. Inténtalo de nuevo." : "Ese comando ya no espera respuesta.");
    shown = "";
    refresh();
  }

  async function allow(id) {
    const { data, error } = await client().rpc("terminal_allow", { p_id: id });
    if (error || !data) window.alert(error ? "No hay conexión. Inténtalo de nuevo." : "Ya no se puede: la terminal se cerró o ese comando caducó.");
    shown = "";
    refresh();
  }
  async function revoke(ia) {
    const { error } = await client().rpc("terminal_revoke", { p_client: ia });
    if (error) window.alert("No hay conexión. Inténtalo de nuevo.");
    shown = "";
    refresh();
  }
  function trusted(grant) {
    const row = node("div", "row");
    row.append(node("span", "", `${grant.name} puede trabajar sin preguntar.`), button("Quitar", "btn btn--danger", () => revoke(grant.client_id)));
    return row;
  }

  // «free»: abierta con «icegloo servir», se puede dar permiso para todo.
  function ask(item, project, free) {
    const box = node("article", "ask");
    box.append(node("strong", "", `${item.author_name} quiere ejecutar en «${project}»${item.folder ? ", carpeta " + visible(item.folder) : ""}:`), node("pre", "screen", visible(item.command)));
    if (item.decision) {
      box.append(node("p", "muted", item.decision === "aprobado" ? "Aprobado. Esperando a la terminal…" : "Rechazado. Esperando a la terminal…"));
      return box;
    }
    const row = node("div", "row");
    row.append(button("Rechazar", "btn btn--danger", () => decide(item.id, false)), button(free ? "Solo esta vez" : "Aprobar y ejecutar", free ? "btn" : "btn btn--main", () => decide(item.id, true)));
    if (free) row.append(button("Permitir todo", "btn btn--main", () => allow(item.id)));
    box.append(node("p", "muted", free ? "Si permites todo, no volverá a preguntarte hasta que cierres el servidor. Puede hacer lo mismo que tú en ese equipo." : "Léelo antes de aprobar: puede hacer lo mismo que tú en esa terminal. Si no la abriste con --web, responde allí."), row);
    return box;
  }

  async function refresh() {
    clearTimeout(timer);
    const turn = ++run;
    const [sessions, commands, projects, grants] = await Promise.all([
      client().from("terminal_sessions").select("project_id, isolated, seen_at, session, info"),
      client().from("terminal_commands").select("id, project_id, author_name, command, status, decision, output, exit_code, created_at, folder").order("id", { ascending: false }).limit(20),
      client().from("ice_code_projects").select("id, name"),
      client().from("terminal_grants").select("client_id, name, session")
    ]);
    if (turn !== run || !active) return;
    timer = setTimeout(refresh, PERIOD);
    const state = byId("termuxState");
    if (sessions.error || commands.error || projects.error || grants.error) { state.textContent = "Sin conexión"; delete state.dataset.on; return; }
    const names = new Map(projects.data.map((project) => [project.id, project.name]));
    const live = sessions.data.filter((session) => Date.now() - Date.parse(session.seen_at) < 30_000);
    state.textContent = live.length ? "● Conectada: " + live.map((session) => names.get(session.project_id) + (session.info ? " · " + session.info : session.isolated ? " (aislada)" : "")).join(", ") : "○ Sin terminal abierta";
    if (live.length) state.dataset.on = ""; else delete state.dataset.on;

    const waiting = commands.data.filter((item) => item.status === "pendiente" && Date.now() - Date.parse(item.created_at) < 600_000).reverse();
    const free = (item) => live.some((session) => session.session && session.project_id === item.project_id);
    const allowed = grants.data.filter((grant) => live.some((session) => session.session === grant.session));
    const key = JSON.stringify([waiting.map((item) => [item.id, item.decision, free(item)]), allowed]);
    if (key !== shown) byId("termuxAsks").replaceChildren(...waiting.map((item) => ask(item, names.get(item.project_id) ?? "proyecto", free(item))), ...allowed.map(trusted));
    shown = key;

    const log = byId("termuxLog");
    const end = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    log.textContent = commands.data.filter((item) => !waiting.includes(item)).reverse().map((item) =>
      `$ ${visible(item.command)}\n` + (item.status === "terminado" ? `${item.output ? item.output.trimEnd() + "\n" : ""}(código ${item.exit_code})` : `(${STATUS[item.status]})`)).join("\n\n")
      || "Aquí saldrán los comandos que pidan tus IA.\nAbre la terminal con: icegloo servir";
    if (end) log.scrollTop = log.scrollHeight;
  }

  function stop() { active = false; run += 1; clearTimeout(timer); }

  window.IceTermux = {
    show(view) {
      stop();
      if (view !== "termux" || !window.IceCode?.user) return;
      active = true;
      shown = "";
      refresh();
    },
    reset() { stop(); byId("termuxAsks").replaceChildren(); byId("termuxLog").textContent = byId("termuxState").textContent = ""; }
  };
})();
