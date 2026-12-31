/* Chat básico y conexiones MCP. Todo pasa por la función "mcp" del proyecto IceGloo mcp. */
(() => {
  "use strict";
  const { byId, node, button, server, edge } = window.IceUI;
  const URL_API = "https://ptwlwzbhjwdrreeyiisu.supabase.co/functions/v1/mcp";
  let tested = "";
  let generation = 0;
  const api = (body) => server(URL_API, body);
  const teamApi = (body) => edge("team-ai", body);

  // ---- Chat del equipo ----
  const note = (text, tone) => { byId("chatStatus").textContent = text; byId("chatStatus").classList.toggle("error", tone === "error"); };
  const MEMORY = { summary: "memorySummary", done: "memoryDone", pending: "memoryPending" };
  const dirty = new Set();
  let timer = 0;
  let channel = null;
  let again = false;
  let taskSeen = "";
  let team = [];
  let seen = "";
  let teamSeen = "";
  let loading = false;
  let focus = null; // proyecto en el que pueden trabajar las IA
  let own = [];
  let studioProject = null;

  // ---- Proyecto de la IA ----
  function renderFocus() {
    const select = byId("aiProject");
    select.replaceChildren(...(focus ? [] : [new Option("Elige un proyecto…", "")]), ...own.map((project) => new Option(project.name, project.id)));
    select.value = focus ?? "";
    const here = byId("aiHere");
    here.hidden = !studioProject || studioProject.id === focus || !own.includes(studioProject) || document.body.dataset.view !== "studio";
    here.textContent = here.hidden ? "" : `Que la IA trabaje en «${studioProject.name}»`;
    byId("chatInput").disabled = byId("chatSend").disabled = !focus;
    window.IceGuides.project(own.find((project) => project.id === focus)?.name);
  }

  // Todo lo que se ve del equipo es del proyecto elegido: al cambiar se vacía.
  function clearTeamView() {
    seen = teamSeen = taskSeen = "";
    team = [];
    dirty.clear();
    byId("memoryForm").reset();
    for (const id of ["chatList", "teamList", "taskList"]) byId(id).replaceChildren();
    byId("memoryStatus").textContent = byId("teamStatus").textContent = byId("taskStatus").textContent = "";
    mentions(false);
  }

  function setFocus(id) {
    if (id === focus) return;
    focus = id;
    generation += 1;
    clearTeamView();
    note(id ? "" : "Elige el proyecto en el que trabajarán tus IA.");
    renderFocus();
  }

  async function loadFocus(current) {
    const { data, error } = await window.iceClient.from("team_focus").select("project_id").maybeSingle();
    if (current !== generation) return;
    if (error) throw error;
    const id = data?.project_id ?? null;
    if (id !== focus) setFocus(id);
    else { if (!id) note("Elige el proyecto en el que trabajarán tus IA."); renderFocus(); }
  }

  async function chooseProject(id) {
    if (!id) return;
    const table = () => window.iceClient.from("team_focus");
    let result = await table().update({ project_id: id }).neq("project_id", id).select("project_id");
    if (!result.error && !result.data.length) result = await table().insert({ project_id: id });
    if (result.error) { note("No se pudo cambiar el proyecto.", "error"); renderFocus(); return; }
    setFocus(id);
    refresh();
  }

  function bubble(message) {
    const mine = !message.author_client && message.author_name === "Tú";
    const element = node("div", "bubble bubble--" + (mine ? "user" : "assistant"));
    if (!mine) element.append(node("strong", "bubble-author", message.author_name));
    element.append(node("span", "", message.content));
    return element;
  }

  async function loadMessages(current) {
    const { data, error } = await window.iceClient.from("team_messages")
      .select("id, author_client, author_name, content").eq("project_id", focus).order("id", { ascending: false }).limit(100);
    if (current !== generation) return;
    if (error) throw error;
    const key = data.map((row) => row.id).join();
    if (key === seen) return;
    seen = key;
    byId("chatList").replaceChildren(...data.reverse().map(bubble));
    byId("chatList").scrollTop = byId("chatList").scrollHeight;
    note(data.length ? "" : "Aún no hay mensajes.");
  }

  async function loadMemory(current) {
    const { data, error } = await window.iceClient.from("team_memory").select("summary, done, pending").eq("project_id", focus).maybeSingle();
    if (current !== generation) return;
    if (error) throw error;
    // No pisa lo que el usuario está escribiendo.
    for (const [key, id] of Object.entries(MEMORY)) if (!dirty.has(key) && document.activeElement !== byId(id)) byId(id).value = data?.[key] ?? "";
  }

  async function loadTeam(current) {
    const tokens = await window.iceClient.from("mcp_tokens").select("client_id, client_name").gt("expires_at", new Date().toISOString());
    const agents = await window.iceClient.from("team_agents").select("client_id, provider, model, last_error");
    const saved = await window.iceClient.from("team_members").select("client_id, alias, role, coordinator, project_id");
    if (current !== generation) return;
    if (tokens.error || agents.error || saved.error) throw tokens.error || agents.error || saved.error;
    const info = new Map(tokens.data.map((token) => [token.client_id, { fallback: token.client_name }]));
    for (const agent of agents.data) info.set(agent.client_id, { agent });
    window.IceGuides.providers(agents.data.map((agent) => agent.provider));
    // En un proyecto nuevo para la IA conserva el nombre que tenía en otro.
    const members = [...info].map(([id, extra]) => {
      const rows = saved.data.filter((row) => row.client_id === id);
      const row = rows.find((item) => item.project_id === focus)
        ?? { client_id: id, alias: rows[0]?.alias ?? (extra.fallback || "IA").slice(0, 40), role: "", coordinator: false };
      return { client_id: id, alias: row.alias, role: row.role, coordinator: row.coordinator, agent: extra.agent };
    });
    const key = JSON.stringify(members);
    if (key === teamSeen || byId("teamList").contains(document.activeElement) && document.activeElement.type === "text") return;
    teamSeen = key;
    team = members;
    taskSeen = "";
    byId("teamStatus").textContent = members.length ? "" : "Todavía no hay ninguna IA conectada.";
    byId("teamList").replaceChildren(...(focus ? members.map(memberCard) : []));
    const api = members.filter((member) => member.agent);
    byId("apiStatus").textContent = api.length ? "" : "No has agregado ninguna.";
    byId("apiList").replaceChildren(...api.map(apiCard));
  }

  const instruction = (member) => `Usa IceGloo. Eres «${member.alias}» en mi equipo. Revisa team_status y el chat, haz tu parte y marca tus tareas. Después llama a wait_for_messages en bucle y responde a lo nuevo hasta que te diga "para".`;

  function memberCard(member) {
    const card = node("div", "member");
    const name = node("input", "input");
    name.type = "text";
    name.maxLength = 40;
    name.value = member.alias;
    name.setAttribute("aria-label", "Nombre de la IA");
    name.addEventListener("change", () => saveMember(member, { alias: name.value.trim() || member.alias }));
    const pick = node("input");
    pick.type = "radio";
    pick.name = "coordinator";
    pick.checked = member.coordinator;
    pick.addEventListener("change", () => choose(member));
    const label = node("label", "check");
    label.append(pick, " Coordinadora");
    card.append(name, label, node("small", "muted", member.role ? "Rol: " + member.role : "Sin rol todavía"));
    if (member.agent) {
      card.append(node("small", "muted", `Por API: ${member.agent.provider} · ${member.agent.model}`));
      if (member.agent.last_error) card.append(node("small", "error", member.agent.last_error));
    } else {
      const copy = button("Copiar instrucción", "btn", async () => {
        try { await navigator.clipboard.writeText(instruction(member)); copy.textContent = "Copiada"; }
        catch { prompt("Copia la instrucción", instruction(member)); }
      });
      card.append(copy);
    }
    return card;
  }

  // ---- IA por API ----
  function apiCard(member) {
    const card = node("div", "member agent-card");
    card.append(window.IceGuides.avatar(member.agent.provider), node("strong", "", member.alias), node("small", "muted", `${member.agent.provider} · ${member.agent.model}`));
    if (member.agent.last_error) card.append(node("small", "error", member.agent.last_error));
    card.append(button("Quitar IA", "btn btn--danger", () => removeAgent(member)));
    return card;
  }

  // ---- Panel y menciones ----
  function panel(open) {
    byId("chatPanel").hidden = !open;
    byId("panelButton").setAttribute("aria-expanded", String(open));
  }

  function mentions(open) {
    const menu = byId("mentionMenu");
    menu.hidden = !open;
    byId("mentionButton").setAttribute("aria-expanded", String(open));
    if (!open) return;
    menu.replaceChildren(...["todos", ...team.map((member) => member.alias)].map((name) => button("@" + name, "btn", () => {
      const input = byId("chatInput");
      input.value = (input.value.trim() + " @" + name).trim() + " ";
      mentions(false);
      input.focus();
    })));
  }

  const agentNote = (text) => { byId("agentStatus").textContent = text; };
  const credentials = () => ({ provider: byId("agentProvider").value, key: byId("agentKey").value.trim() });
  function forgetModels() { byId("agentModel").replaceChildren(); byId("agentAdd").disabled = true; }

  async function loadModels() {
    forgetModels();
    agentNote("Comprobando la clave…");
    try {
      const { models } = await teamApi({ action: "models", ...credentials() });
      byId("agentModel").replaceChildren(...models.map((model) => new Option(model, model)));
      byId("agentAdd").disabled = !models.length;
      agentNote(models.length ? "Elige un modelo." : "Esa clave no tiene modelos.");
    } catch (error) { agentNote(error.message); }
  }

  async function addAgent(event) {
    event.preventDefault();
    const name = byId("agentName").value.trim();
    if (!name) { agentNote("Escribe un nombre."); return; }
    byId("agentAdd").disabled = true;
    agentNote("Agregando…");
    try {
      await teamApi({ action: "add", name, model: byId("agentModel").value, can_write: byId("agentWrite").checked, ...credentials() });
      byId("agentForm").reset();
      forgetModels();
      agentNote("IA agregada.");
      teamSeen = "";
      refresh();
    } catch (error) { agentNote(error.message); byId("agentAdd").disabled = false; }
  }

  async function removeAgent(member) {
    if (!confirm(`¿Quitar "${member.alias}" y borrar su clave?`)) return;
    try { await teamApi({ action: "delete", client_id: member.client_id }); teamSeen = ""; refresh(); }
    catch (error) { byId("apiStatus").textContent = error.message; }
  }

  // ---- Tareas ----
  const STATES = { pendiente: "Pendiente", en_proceso: "En proceso", terminada: "Terminada" };

  async function loadTasks(current) {
    const { data, error } = await window.iceClient.from("team_tasks").select("id, title, assignee, status").eq("project_id", focus).order("id", { ascending: true }).limit(100);
    if (current !== generation) return;
    if (error) throw error;
    const key = JSON.stringify(data);
    if (key === taskSeen) return;
    taskSeen = key;
    byId("taskStatus").textContent = data.length ? "" : "No hay tareas.";
    byId("taskList").replaceChildren(...data.map((task) => {
      const card = node("div", "member");
      const status = node("select", "input");
      status.setAttribute("aria-label", "Estado");
      status.append(...Object.entries(STATES).map(([value, text]) => new Option(text, value)));
      status.value = task.status;
      status.addEventListener("change", () => changeTask(task.id, { status: status.value }));
      const who = node("select", "input");
      who.setAttribute("aria-label", "Responsable");
      who.append(new Option("Sin asignar", ""), ...team.map((member) => new Option(member.alias, member.client_id)));
      who.value = task.assignee ?? "";
      who.addEventListener("change", () => changeTask(task.id, { assignee: who.value || null }));
      const controls = node("div", "row");
      controls.append(status, who, button("Borrar", "btn btn--danger", async () => {
        const result = await window.iceClient.from("team_tasks").delete().eq("id", task.id);
        if (result.error) byId("taskStatus").textContent = "No se pudo borrar.";
        refresh();
      }));
      card.append(node("strong", "", task.title), controls);
      return card;
    }));
  }

  async function changeTask(id, change) {
    const { error } = await window.iceClient.from("team_tasks").update({ ...change, updated_at: new Date().toISOString() }).eq("id", id);
    if (error) byId("taskStatus").textContent = "No se pudo guardar.";
    refresh();
  }

  async function addTask(event) {
    event.preventDefault();
    const title = byId("taskTitle").value.trim();
    if (!title) return;
    if (!focus) { byId("taskStatus").textContent = "Elige primero el proyecto."; return; }
    const { error } = await window.iceClient.from("team_tasks").insert({ title, project_id: focus });
    if (error) { byId("taskStatus").textContent = "No se pudo añadir."; return; }
    byId("taskTitle").value = "";
    refresh();
  }

  // Guarda sin tocar el rol, que lo reparte la coordinadora.
  async function writeMember(member, change) {
    const table = () => window.iceClient.from("team_members");
    const updated = await table().update(change).eq("client_id", member.client_id).eq("project_id", focus).select("client_id");
    if (updated.error) throw updated.error;
    if (updated.data.length) return;
    const added = await table().insert({ client_id: member.client_id, project_id: focus, alias: member.alias, ...change });
    if (added.error) throw added.error;
  }

  async function saveMember(member, change) {
    try { await writeMember(member, change); byId("teamStatus").textContent = "Guardado."; }
    catch { byId("teamStatus").textContent = "No se pudo guardar."; }
    teamSeen = "";
    refresh();
  }

  async function choose(member) {
    const cleared = await window.iceClient.from("team_members").update({ coordinator: false }).eq("coordinator", true).eq("project_id", focus);
    if (cleared.error) { byId("teamStatus").textContent = "No se pudo guardar."; return; }
    saveMember(member, { coordinator: true });
  }

  async function refresh() {
    // Si llega un cambio mientras se carga, se vuelve a cargar al terminar.
    if (loading) { again = true; return; }
    loading = true;
    const current = generation;
    try {
      await loadFocus(current);
      // Si cambió el proyecto, esta carga ya no vale y se repite.
      if (current !== generation) { again = true; return; }
      if (!focus) { await loadTeam(current); return; }
      await loadMessages(current);
      await loadMemory(current);
      await loadTeam(current);
      await loadTasks(current);
    } catch { if (current === generation) note("No se pudo actualizar el chat.", "error"); }
    finally {
      loading = false;
      if (again) { again = false; refresh(); }
    }
  }

  function openChat(open) {
    clearInterval(timer);
    if (channel) { window.iceClient.removeChannel(channel); channel = null; }
    if (!open) return;
    refresh();
    // Tiempo real; la consulta cada 30 s solo cubre cortes de conexión y borrados.
    channel = window.iceClient.channel("equipo");
    for (const table of ["team_messages", "team_tasks", "team_memory", "team_members"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, refresh);
    }
    channel.subscribe();
    timer = setInterval(() => { if (!document.hidden) refresh(); }, 30000);
  }

  async function send(event) {
    event.preventDefault();
    const content = byId("chatInput").value.trim();
    if (!content || !focus || byId("chatSend").disabled) return;
    byId("chatSend").disabled = true;
    const { error } = await window.iceClient.from("team_messages").insert({ content, project_id: focus });
    byId("chatSend").disabled = false;
    if (error) { note("No se pudo enviar.", "error"); return; }
    byId("chatInput").value = "";
    refresh();
    teamApi({ action: "wake" }).catch(() => {});
  }

  async function clearChat() {
    if (!focus || !confirm("¿Borrar todos los mensajes del chat de este proyecto?")) return;
    const { error } = await window.iceClient.from("team_messages").delete().eq("project_id", focus);
    if (error) { note("No se pudo borrar.", "error"); return; }
    seen = "-";
    refresh();
  }

  async function saveMemory(event) {
    event.preventDefault();
    if (!dirty.size || !focus) return;
    const change = { updated_at: new Date().toISOString() };
    for (const key of dirty) change[key] = byId(MEMORY[key]).value;
    const table = () => window.iceClient.from("team_memory");
    let result = await table().update(change).eq("project_id", focus).select("user_id");
    if (!result.error && !result.data.length) result = await table().insert({ ...change, project_id: focus });
    byId("memoryStatus").textContent = result.error ? "No se pudo guardar." : "Memoria guardada.";
    if (!result.error) dirty.clear();
  }

  // ---- MCP ----
  function state(label, detail = "") {
    byId("mcpState").textContent = label;
    byId("mcpState").dataset.state = label;
    byId("mcpDetail").textContent = detail;
  }

  function toolList(tools) {
    if (!tools.length) return node("p", "muted", "El servidor no ofrece herramientas.");
    const list = node("ul", "tool-list");
    list.append(...tools.map((tool) => {
      const item = node("li");
      item.append(node("strong", "", tool.name), node("small", "", tool.description));
      return item;
    }));
    return list;
  }

  function invalidate() {
    tested = "";
    byId("mcpSave").disabled = true;
    byId("mcpResult").replaceChildren();
    state("Sin configurar");
  }

  async function test(event) {
    event.preventDefault();
    const url = byId("mcpUrl").value.trim();
    invalidate();
    state("Probando");
    byId("mcpTest").disabled = true;
    try {
      const info = await api({ action: "test", url });
      if (url !== byId("mcpUrl").value.trim()) return;
      tested = url;
      byId("mcpSave").disabled = false;
      state("Conectado", `${info.server_name} ${info.server_version} · ${info.tools.length} herramientas (solo lectura)`);
      byId("mcpResult").replaceChildren(toolList(info.tools));
    } catch (error) { state("Error", error.message); }
    finally { byId("mcpTest").disabled = false; }
  }

  async function save() {
    const name = byId("mcpName").value.trim();
    if (!name) { byId("mcpDetail").textContent = "Escribe un nombre para la conexión."; return; }
    byId("mcpSave").disabled = true;
    try {
      await api({ action: "save", name, url: tested });
      byId("mcpForm").reset();
      invalidate();
      loadConnections();
    } catch (error) { state("Error", error.message); }
  }

  async function loadConnections() {
    const current = generation;
    const status = byId("mcpListStatus");
    status.textContent = "Cargando…";
    try {
      const rows = await api({ action: "list" });
      if (current !== generation) return;
      status.textContent = rows.length ? "" : "No hay conexiones guardadas.";
      byId("mcpList").replaceChildren(...rows.map((row) => {
        const card = node("article", "store-card");
        const tools = node("details");
        tools.append(node("summary", "", `${row.tools.length} herramientas`), toolList(row.tools));
        const remove = node("button", "btn btn--danger", "Eliminar");
        remove.type = "button";
        remove.addEventListener("click", async () => {
          if (!confirm(`¿Eliminar la conexión "${row.name}"?`)) return;
          try { await api({ action: "delete", id: row.id }); loadConnections(); }
          catch (error) { status.textContent = error.message; }
        });
        const retest = node("button", "btn", "Probar");
        retest.type = "button";
        retest.addEventListener("click", () => {
          byId("mcpName").value = row.name;
          byId("mcpUrl").value = row.url;
          byId("mcpForm").requestSubmit();
          byId("mcpForm").scrollIntoView({ behavior: "smooth" });
        });
        const actions = node("div", "row");
        actions.append(retest, remove);
        card.append(node("h3", "", row.name), node("p", "", row.url),
          node("small", "", "Última prueba correcta: " + new Date(row.tested_at).toLocaleString("es")), tools, actions);
        return card;
      }));
    } catch (error) { status.textContent = error.message; }
  }

  // ---- Apps de IA que iniciaron sesión con tu cuenta ----
  async function loadLinks() {
    const current = generation;
    const { data, error } = await window.iceClient.from("mcp_tokens")
      .select("id, client_name, can_write, can_publish, created_at, last_used_at")
      .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false });
    if (current !== generation) return;
    if (error) { byId("linkStatus").textContent = "No se pudieron cargar las apps."; return; }
    byId("linkStatus").textContent = data.length ? "" : "Ninguna app tiene acceso.";
    byId("linkList").replaceChildren(...data.map((link) => {
      const item = node("li");
      const can = ["leer", link.can_write && "escribir", link.can_publish && "publicar"].filter(Boolean).join(", ");
      const revoke = node("button", "btn btn--danger", "Revocar");
      revoke.type = "button";
      revoke.addEventListener("click", async () => {
        if (!confirm(`¿Quitar el acceso a "${link.client_name}"?`)) return;
        const result = await window.iceClient.from("mcp_tokens").delete().eq("id", link.id);
        if (result.error) { byId("linkStatus").textContent = "No se pudo revocar."; return; }
        loadLinks();
      });
      item.className = "app-card";
      item.append(window.IceGuides.avatar(link.client_name), node("strong", "", link.client_name), node("small", "", "Permisos: " + can),
        node("small", "", "Conectada " + new Date(link.created_at).toLocaleDateString("es") + (link.last_used_at ? " · usada " + new Date(link.last_used_at).toLocaleString("es") : " · sin usar")), revoke);
      return item;
    }));
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(byId("linkUrl").value); byId("linkStatus").textContent = "Copiado."; }
    catch { byId("linkUrl").select(); byId("linkStatus").textContent = "Mantén pulsado para copiar."; }
  }

  // Al cerrar sesión no debe quedar nada de la cuenta anterior en pantalla.
  function reset() {
    generation += 1;
    focus = studioProject = null;
    own = [];
    byId("aiProject").replaceChildren();
    byId("aiHere").hidden = true;
    byId("chatList").replaceChildren();
    byId("mcpList").replaceChildren();
    byId("chatForm").reset();
    openChat(false);
    byId("memoryForm").reset();
    byId("teamList").replaceChildren();
    byId("apiList").replaceChildren();
    byId("apiStatus").textContent = "";
    panel(false);
    mentions(false);
    byId("teamStatus").textContent = "";
    byId("memoryStatus").textContent = "";
    dirty.clear();
    seen = teamSeen = taskSeen = "";
    team = [];
    byId("taskList").replaceChildren();
    byId("taskForm").reset();
    byId("agentForm").reset();
    forgetModels();
    agentNote("");
    byId("mcpForm").reset();
    invalidate();
    note("");
    byId("linkList").replaceChildren();
    byId("linkStatus").textContent = "";
    window.IceGuides.reset();
  }

  byId("aiProject").addEventListener("change", (event) => chooseProject(event.target.value));
  byId("aiHere").addEventListener("click", () => chooseProject(studioProject.id));
  byId("chatForm").addEventListener("submit", send);
  byId("chatClear").addEventListener("click", clearChat);
  byId("panelButton").addEventListener("click", () => panel(byId("chatPanel").hidden));
  byId("panelClose").addEventListener("click", () => panel(false));
  byId("mentionButton").addEventListener("click", () => mentions(byId("mentionMenu").hidden));
  document.addEventListener("keydown", (event) => { if (event.key === "Escape") { panel(false); mentions(false); } });
  byId("taskForm").addEventListener("submit", addTask);
  byId("agentForm").addEventListener("submit", addAgent);
  byId("agentModels").addEventListener("click", loadModels);
  byId("agentProvider").addEventListener("change", forgetModels);
  byId("agentKey").addEventListener("input", forgetModels);
  byId("memoryForm").addEventListener("submit", saveMemory);
  for (const [key, id] of Object.entries(MEMORY)) byId(id).addEventListener("input", () => { dirty.add(key); byId("memoryStatus").textContent = ""; });
  byId("linkCopy").addEventListener("click", copyLink);
  byId("mcpForm").addEventListener("submit", test);
  byId("mcpSave").addEventListener("click", save);
  byId("mcpUrl").addEventListener("input", invalidate);

  window.IceMcp = {
    show(view) {
      // El mismo chat vive junto al editor en el Studio y a pantalla completa en Chat.
      byId(view === "studio" ? "studioDock" : "chatView").append(byId("chatDock"));
      openChat(view === "chat" || view === "studio");
      panel(view === "studio" && window.matchMedia("(min-width: 1100px)").matches);
      mentions(false);
      renderFocus();
      if (view === "mcp") { teamSeen = ""; refresh(); loadConnections(); loadLinks(); }
    },
    projects(list, current) { own = list; studioProject = current; renderFocus(); },
    refocus() { if (channel) refresh(); },
    reset
  };
})();
