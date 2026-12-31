/* Studio: proyectos, archivos, editor y navegación de la aplicación. */
(() => {
  "use strict";
  const { byId, node: element } = window.IceUI;
  const VIEWS = { inicio: "Inicio", store: "Store", studio: "Studio", groups: "Grupos", chat: "Chat IA", termux: "Terminal Termux", mcp: "Conectores", team: "Colaborar", library: "Biblioteca", analytics: "Analíticas", history: "Historial", news: "Novedades", account: "Cuenta", settings: "Ajustes", admin: "Administración" };
  const open = []; // pestañas abiertas del proyecto actual
  const folded = new Set();
  const prefs = {
    get: (name, fallback) => { try { return localStorage.getItem("icegloo-" + name) ?? fallback; } catch { return fallback; } },
    set: (name, value) => { try { localStorage.setItem("icegloo-" + name, value); } catch {} }
  };

  const STARTER = {
    "index.html": `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Mi sitio</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
    <h1>Mi sitio</h1>
    <button id="boton" type="button">Contar</button>
    <p id="texto"></p>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
    "styles.css": `body { font-family: system-ui, sans-serif; background: #10121a; color: #fff; display: grid; place-items: center; min-height: 100vh; margin: 0; text-align: center; }
button { padding: 12px 20px; border: 0; border-radius: 10px; background: #38bdf8; color: #04121c; font: inherit; }
`,
    "app.js": `const boton = document.querySelector("#boton");
const texto = document.querySelector("#texto");
let cuenta = Number(localStorage.getItem("cuenta") || 0);
const mostrar = () => (texto.textContent = "Has contado " + cuenta);

boton.addEventListener("click", () => {
  cuenta += 1;
  localStorage.setItem("cuenta", cuenta);
  mostrar();
});
mostrar();
`
  };

  const LIST = "id, owner_id, name, main_file, is_team, updated_at"; // sin archivos: la lista carga rápido
  const FIELDS = "id, owner_id, name, files, main_file, is_team, updated_at";
  const state = { client: null, user: null, projects: [], project: null, file: null, editor: null, timer: null, poll: null, base: null, dirty: false, saving: Promise.resolve(true), loading: false };

  function status(message, tone = "info") {
    byId("saveState").textContent = message;
    byId("saveState").dataset.tone = tone;
  }

  function show(view) {
    if (!VIEWS[view]) view = "inicio";
    prefs.set("view", view);
    for (const page of document.querySelectorAll(".view")) page.hidden = page.id !== view + "View";
    for (const button of document.querySelectorAll("[data-view]")) {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page"); else button.removeAttribute("aria-current");
    }
    byId("crumb").replaceChildren("Workspace / ", element("b", "", VIEWS[view]));
    byId("topSearch").placeholder = view === "studio" ? "Buscar archivos…" : "Buscar en la Store…";
    document.body.dataset.view = view;
    menu(false);
    if (view === "store") window.IceStore?.load();
    window.IceMcp?.show(view);
    window.IceSections?.show(view);
    window.IceGroups?.show(view);
    window.IceAdmin?.show(view);
    window.IceTermux?.show(view);
    window.IcePages?.show(view);
    window.IceLive?.run();
    if (view === "studio") refreshProjects();
    if (view === "studio") requestAnimationFrame(() => state.editor?.refresh());
  }

  const mode = (name) => ({
    html: "htmlmixed", htm: "htmlmixed", css: "css", js: "javascript", mjs: "javascript", svg: "xml", xml: "xml",
    json: { name: "javascript", json: true }, ts: "text/typescript", py: "python", md: "markdown"
  })[name.split(".").pop().toLowerCase()] || "text/plain";

  function mainFile() {
    const { project } = state;
    if (project.main_file in project.files) return project.main_file;
    return "index.html" in project.files ? "index.html" : Object.keys(project.files).sort()[0];
  }

  const ICONS = { html: "🟧", htm: "🟧", css: "🟦", js: "🟨", mjs: "🟨", ts: "🔷", json: "🟫", md: "ⓘ", py: "🐍" };
  const icon = (name) => ICONS[name.split(".").pop().toLowerCase()] || "📄";

  function fileButton(name, label, depth) {
    const main = mainFile();
    const button = element("button", "tree-item file-chip" + (name === state.file ? " is-active" : ""), `${icon(name)} ${label}${name === main ? " ★" : ""}`);
    button.type = "button";
    button.style.paddingLeft = 10 + depth * 14 + "px";
    button.addEventListener("click", () => { explorer(false); openFile(name); });
    return button;
  }

  // Los nombres con "/" se muestran como carpetas.
  function tree(names, prefix, depth) {
    const folders = new Set();
    const files = [];
    for (const name of names) {
      const rest = name.slice(prefix.length);
      if (rest.includes("/")) folders.add(rest.split("/")[0]); else files.push(name);
    }
    const nodes = [];
    for (const folder of [...folders].sort()) {
      const path = prefix + folder + "/";
      const shut = folded.has(path);
      const button = element("button", "tree-item", `${shut ? "▸" : "▾"} ${folder}`);
      button.type = "button";
      button.style.paddingLeft = 10 + depth * 14 + "px";
      button.addEventListener("click", () => { if (shut) folded.delete(path); else folded.add(path); renderFiles(); });
      nodes.push(button);
      if (!shut) nodes.push(...tree(names.filter((name) => name.startsWith(path)), path, depth + 1));
    }
    return nodes.concat(files.sort().map((name) => fileButton(name, name.slice(prefix.length), depth)));
  }

  function renderTabs() {
    for (let i = open.length - 1; i >= 0; i--) if (!(open[i] in state.project.files)) open.splice(i, 1);
    byId("openTabs").replaceChildren(...open.map((name) => {
      const tab = element("span", "tab" + (name === state.file ? " is-active" : ""));
      const label = element("button", "tab-name", `${icon(name)} ${name.split("/").pop()}`);
      label.type = "button";
      label.title = name;
      label.addEventListener("click", () => openFile(name));
      tab.append(label);
      if (open.length > 1) {
        const close = element("button", "tab-close", "×");
        close.type = "button";
        close.setAttribute("aria-label", "Cerrar " + name);
        close.addEventListener("click", () => {
          open.splice(open.indexOf(name), 1);
          if (name === state.file) openFile(open.at(-1)); else renderTabs();
        });
        tab.append(close);
      }
      return tab;
    }));
  }

  function renderFiles() {
    const names = Object.keys(state.project.files);
    const query = byId("topSearch").value.trim().toLowerCase();
    const found = query ? names.filter((name) => name.toLowerCase().includes(query)).sort().map((name) => fileButton(name, name, 0)) : tree(names, "", 0);
    byId("fileList").replaceChildren(element("div", "tree-root", "▾ " + state.project.name), ...found);
    renderTabs();
    const select = byId("mainSelect");
    select.replaceChildren(...names.sort().map((name) => new Option(name, name)));
    select.value = mainFile();
  }

  function renderProjects() {
    const group = (label, list) => {
      const node = document.createElement("optgroup");
      node.label = label;
      node.append(...list.map((project) => new Option(project.name, project.id)));
      return node;
    };
    const solo = state.projects.filter((project) => !project.is_team && project.owner_id === state.user.id);
    const shared = state.projects.filter((project) => !project.is_team && project.owner_id !== state.user.id);
    const team = state.projects.filter((project) => project.is_team);
    byId("projectSelect").replaceChildren(group("Míos", solo), ...(team.length ? [group("Team", team)] : []), ...(shared.length ? [group("De mis grupos", shared)] : []));
    byId("projectSelect").value = state.project.id;
    byId("projectName").value = state.project.name;
    window.IceMcp?.projects(state.projects.filter((project) => project.owner_id === state.user.id), state.project);
  }

  function openFile(name) {
    state.file = name;
    if (!open.includes(name)) open.push(name);
    prefs.set("file:" + state.project.id, name);
    const content = state.project.files[name];
    const binary = content.startsWith("data:");
    state.loading = true;
    if (state.editor) {
      state.editor.setOption("mode", binary ? "text/plain" : mode(name));
      state.editor.setOption("readOnly", binary);
      state.editor.setValue(binary ? "Archivo importado (imagen, audio u otro). No se edita como texto." : content);
      state.editor.clearHistory();
      requestAnimationFrame(() => state.editor?.refresh());
    }
    state.loading = false;
    renderFiles();
  }

  function changed() {
    state.dirty = true;
    status("Sin guardar…", "pending");
    window.IceLive?.soon();
    clearTimeout(state.timer);
    state.timer = setTimeout(save, 800);
  }

  const snapshot = (project) => ({ name: project.name, main_file: project.main_file, files: { ...project.files } });

  // Une lo que llega del servidor sin tocar lo que aquí aún no se ha guardado.
  function merge(remote) {
    const { project, base } = state;
    const current = state.file;
    const before = project.files[current];
    for (const name of new Set([...Object.keys(base.files), ...Object.keys(remote.files)])) {
      if (project.files[name] !== base.files[name]) continue;
      if (name in remote.files) project.files[name] = remote.files[name]; else delete project.files[name];
    }
    if (project.name === base.name) project.name = remote.name;
    if (project.main_file === base.main_file) project.main_file = remote.main_file;
    project.updated_at = remote.updated_at;
    state.base = snapshot(remote);
    renderProjects();
    if (!(current in project.files)) openFile(mainFile());
    else if (project.files[current] !== before) {
      const cursor = state.editor?.getCursor();
      openFile(current);
      if (cursor) state.editor.setCursor(cursor);
    } else renderFiles();
  }

  function save() {
    clearTimeout(state.timer);
    state.saving = state.saving.then(async () => {
      const { project, client, base } = state;
      if (!state.dirty || !project || !client) return true;
      state.dirty = false;
      status("Guardando…", "pending");
      const sent = snapshot(project);
      const changes = Object.fromEntries(Object.entries(sent.files).filter(([name, content]) => base.files[name] !== content));
      const removed = Object.keys(base.files).filter((name) => !(name in sent.files));
      const { data, error } = await client.rpc("save_ice_project", {
        p_id: project.id, p_set: changes, p_delete: removed,
        p_name: sent.name === base.name ? null : sent.name.trim() || "Sin nombre",
        p_main: sent.main_file === base.main_file ? null : sent.main_file
      });
      if (error || !data?.[0]) {
        state.dirty = true;
        retry();
        status("No se pudo guardar (conexión, permiso o más de 2 MB). Se reintentará.", "error");
        return false;
      }
      if (state.project !== project) return true;
      state.base = sent;
      merge(data[0]);
      if (!state.dirty) status("Guardado", "success");
      return true;
    }).catch(() => { state.dirty = true; retry(); status("No se pudo guardar. Se reintentará.", "error"); return false; });
    return state.saving;
  }

  // Un fallo de conexión no debe perder el trabajo: se intenta de nuevo sin esperar a otro cambio.
  function retry() {
    clearTimeout(state.timer);
    state.timer = setTimeout(save, 10_000);
  }

  // En proyectos Team se traen los cambios de los demás cada pocos segundos.
  async function pull() {
    const { project, client } = state;
    if (!project || document.hidden || byId("studioView").hidden) return;
    const { data } = await client.from("ice_code_projects").select("updated_at").eq("id", project.id).maybeSingle();
    if (state.project !== project) return;
    if (!data) { status("Ya no tienes acceso a este proyecto", "error"); return; }
    if (data.updated_at === project.updated_at) return;
    const full = await client.from("ice_code_projects").select(FIELDS).eq("id", project.id).maybeSingle();
    if (full.data && state.project === project) { merge(full.data); window.IceLive?.soon(); status("Proyecto actualizado", "success"); }
  }

  let opening = 0;
  async function openProject(project) {
    const turn = ++opening;
    if (state.project && state.project !== project && !(await save())) {
      if (!confirm("Los últimos cambios no se pudieron guardar. ¿Cambiar de proyecto y perderlos?")) { renderProjects(); return; }
      state.dirty = false;
    }
    if (state.project !== project || !state.dirty) {
      const { user } = state;
      const { data, error } = await state.client.from("ice_code_projects").select(FIELDS).eq("id", project.id).maybeSingle();
      if (state.user !== user || turn !== opening) return; // ya se eligió otro proyecto
      if (error || !data) {
        status(error ? "No se pudo abrir el proyecto. Revisa la conexión." : "Ya no tienes acceso a este proyecto", "error");
        if (state.project) renderProjects();
        return;
      }
      Object.assign(project, data);
    }
    if (state.project !== project) { open.length = 0; folded.clear(); }
    state.project = project;
    byId("historyBox").hidden = true;
    state.base = snapshot(project);
    state.dirty = false;
    prefs.set("project", project.id);
    const empty = !Object.keys(project.files).length;
    if (empty) project.files = { ...STARTER };
    renderProjects();
    const mine = project.owner_id === state.user.id;
    teamPill();
    byId("deleteProjectButton").hidden = !mine;
    byId("publishButton").hidden = !mine;
    byId("apkButton").hidden = !mine;
    byId("windowsButton").hidden = !mine;
    const last = prefs.get("file:" + project.id);
    openFile(last in project.files ? last : mainFile());
    if (empty) changed(); else status("Guardado", "success");
    window.IceLive?.run();
    window.IcePages?.show(document.body.dataset.view);
  }

  async function createProject(name, { team = false, files = STARTER, main = "index.html" } = {}) {
    const { data, error } = await state.client.from("ice_code_projects")
      .insert({ owner_id: state.user.id, name, files, main_file: main, is_team: team })
      .select(FIELDS).single();
    if (error) { status("No se pudo crear el proyecto", "error"); return; }
    state.projects.unshift(data);
    await openProject(data);
  }

  // Trae los proyectos que aparecieron o dejaron de estar disponibles (grupos, equipos).
  async function refreshProjects() {
    const { client, user } = state;
    if (!client || !state.project) return;
    const { data, error } = await client.from("ice_code_projects").select("id");
    if (error || state.user !== user) return;
    const ids = new Set(data.map((row) => row.id));
    const known = new Set(state.projects.map((project) => project.id));
    const added = [...ids].filter((id) => !known.has(id));
    if (!added.length && known.size === ids.size) return;
    let extra = [];
    if (added.length) {
      const result = await client.from("ice_code_projects").select(LIST).in("id", added);
      if (result.error || state.user !== user) return;
      extra = result.data;
    }
    state.projects = [...state.projects.filter((project) => ids.has(project.id)), ...extra];
    if (ids.has(state.project.id)) renderProjects();
    else if (state.projects.length) { state.project = null; state.dirty = false; await openProject(state.projects[0]); }
  }

  async function openById(id) {
    show("studio");
    await refreshProjects();
    const project = state.projects.find((item) => item.id === id);
    if (project) await openProject(project);
  }

  async function openTeam(id) {
    await openById(id);
    if (state.project?.id === id) showTeam();
  }

  // Cuántas personas comparten el proyecto Team.
  async function teamPill() {
    const { project, client } = state;
    const pill = byId("teamPill");
    pill.hidden = true;
    if (!project.is_team) return;
    const { data } = await client.from("ice_code_members").select("email").eq("project_id", project.id);
    if (state.project !== project || !data) return;
    pill.hidden = false;
    pill.replaceChildren(element("span", "", `● ${data.length + 1} en el equipo`), ...data.slice(0, 3).map(({ email }) => element("span", "avatar", email[0].toUpperCase())));
  }

  async function showTeam() {
    const { project, client, user } = state;
    if (!project) return;
    menu(false);
    const mine = project.owner_id === user.id;
    byId("teamError").textContent = "";
    byId("teamSolo").hidden = byId("makeTeamButton").hidden = project.is_team;
    byId("inviteField").hidden = byId("inviteButton").hidden = !mine || !project.is_team;
    byId("leaveTeamButton").hidden = mine || !project.is_team;
    byId("teamDialog").hidden = false;
    byId("memberList").replaceChildren();
    if (!project.is_team) return;
    const { data, error } = await client.from("ice_code_members").select("email").eq("project_id", project.id).order("email");
    if (error) { byId("teamError").textContent = "No se pudo cargar el equipo."; return; }
    byId("memberList").replaceChildren(...data.map(({ email }) => {
      const row = document.createElement("li");
      row.textContent = email;
      if (mine) {
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn--danger";
        remove.textContent = "Quitar";
        remove.addEventListener("click", async () => {
          await client.from("ice_code_members").delete().eq("project_id", project.id).eq("email", email);
          showTeam();
          teamPill();
        });
        row.append(remove);
      }
      return row;
    }));
  }

  async function invite(event) {
    event.preventDefault();
    const email = byId("memberEmail").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { byId("teamError").textContent = "Escribe un correo válido."; return; }
    const { error } = await state.client.from("ice_code_members").insert({ project_id: state.project.id, email });
    if (error) { byId("teamError").textContent = "No se pudo invitar (¿ya está en el equipo?)."; return; }
    byId("memberEmail").value = "";
    showTeam();
    teamPill();
  }

  async function leaveTeam() {
    if (!confirm("¿Salir de este equipo?")) return;
    const { project, client, user } = state;
    await save();
    const { error } = await client.from("ice_code_members").delete().eq("project_id", project.id).eq("email", user.email.toLowerCase());
    if (error) { byId("teamError").textContent = "No se pudo salir."; return; }
    byId("teamDialog").hidden = true;
    state.projects = state.projects.filter((item) => item !== project);
    state.project = null;
    if (state.projects.length) await openProject(state.projects[0]); else await createProject("Mi sitio");
  }

  async function deleteProject() {
    const { project } = state;
    if (!project || !confirm(`¿Eliminar el proyecto "${project.name}" y todos sus archivos?`)) return;
    clearTimeout(state.timer);
    await state.saving;
    const { error } = await state.client.from("ice_code_projects").delete().eq("id", project.id);
    if (error) { status("No se pudo eliminar", "error"); return; }
    state.projects = state.projects.filter((item) => item !== project);
    state.project = null;
    state.dirty = false;
    if (state.projects.length) await openProject(state.projects[0]); else await createProject("Mi sitio");
    window.IceMcp?.refocus();
  }

  function validName(name) {
    return /^[\w. /-]{1,80}$/.test(name) && !name.split("/").some((part) => !part.trim() || part === "." || part === "..") && !["__proto__", "constructor", "prototype"].includes(name);
  }

  function newFile() {
    const name = prompt("Nombre del archivo (ejemplo: about.html, datos.json, main.py)")?.trim();
    if (!name || !state.project) return;
    if (!validName(name) || Object.hasOwn(state.project.files, name)) { status("Nombre no válido o repetido", "error"); return; }
    state.project.files[name] = "";
    openFile(name);
    changed();
  }

  function renameFile() {
    const old = state.file;
    const name = prompt("Nuevo nombre", old)?.trim();
    if (!name || name === old) return;
    if (!validName(name) || Object.hasOwn(state.project.files, name)) { status("Nombre no válido o repetido", "error"); return; }
    const wasMain = mainFile() === old;
    state.project.files[name] = state.project.files[old];
    delete state.project.files[old];
    if (wasMain) state.project.main_file = name;
    openFile(name);
    changed();
  }

  function deleteFile() {
    if (Object.keys(state.project.files).length === 1) { status("El proyecto necesita al menos un archivo", "error"); return; }
    if (!confirm(`¿Eliminar ${state.file}?`)) return;
    delete state.project.files[state.file];
    openFile(mainFile());
    changed();
  }

  // ---- Historial y deshacer ----
  async function showHistory() {
    const box = byId("historyBox");
    if (!box.hidden) { box.hidden = true; return; }
    if (!(await save())) return;
    const { project, client } = state;
    box.hidden = false;
    byId("historyList").replaceChildren();
    byId("historyStatus").textContent = "Cargando…";
    const { data, error } = await client.from("ice_file_versions").select("id, path, by_ai, created_at")
      .eq("project_id", project.id).order("id", { ascending: false }).limit(60);
    if (state.project !== project) return;
    if (error) { byId("historyStatus").textContent = "No se pudo cargar el historial."; return; }
    byId("historyStatus").textContent = data.length ? "Restaurar devuelve el archivo a como estaba." : "Aún no hay versiones anteriores.";
    byId("historyList").replaceChildren(...data.map((version) => {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = `${version.path} · antes de un cambio ${version.by_ai ? "de IA" : "de una persona"} · ${new Date(version.created_at).toLocaleString("es")}`;
      const restore = document.createElement("button");
      restore.type = "button";
      restore.className = "btn";
      restore.textContent = "Restaurar";
      restore.addEventListener("click", () => restoreVersion(version));
      item.append(label, restore);
      return item;
    }));
  }

  async function restoreVersion(version) {
    if (!confirm(`¿Restaurar ${version.path}? La versión actual quedará en el historial.`)) return;
    const { project, client } = state;
    if (!(await save())) return;
    const { data, error } = await client.rpc("restore_file_version", { p_id: version.id });
    if (error || !data?.[0]) { byId("historyStatus").textContent = "No se pudo restaurar (permiso o más de 2 MB)."; return; }
    if (state.project !== project) return;
    merge(data[0]);
    openFile(version.path);
    byId("historyBox").hidden = true;
    status("Versión restaurada", "success");
  }

  async function importFiles(list) {
    for (const file of list) {
      const name = file.name.replace(/[^\w. -]/g, "_").slice(-80);
      if (!validName(name)) continue;
      if (file.size > 1_000_000) { status(`${name} pasa de 1 MB`, "error"); continue; }
      const isText = /\.(html?|css|m?js|ts|json|md|txt|py|svg|xml|csv)$/i.test(name);
      const content = isText ? await file.text() : await new Promise((done) => {
        const reader = new FileReader();
        reader.onload = () => done(reader.result);
        reader.readAsDataURL(file);
      });
      if (Object.hasOwn(state.project.files, name) && !confirm(`¿Reemplazar ${name}?`)) continue;
      state.project.files[name] = content;
      openFile(name);
      changed();
    }
  }

  const runnable = () => state.project && { id: "project-" + state.project.id, files: { ...state.project.files }, entry: mainFile() };
  window.IceLive?.from(runnable);

  function preview() {
    if (state.project) window.IceStore.runPreview(runnable()); else status("Abre un proyecto primero", "error");
  }

  function startEditor() {
    if (state.editor || !window.CodeMirror) return;
    state.editor = window.CodeMirror(byId("codeEditor"), {
      theme: "material-darker", lineNumbers: true, indentUnit: 2, tabSize: 2, lineWrapping: true,
      matchBrackets: true, autoCloseBrackets: true, styleActiveLine: true,
      extraKeys: { "Ctrl-S": save, "Cmd-S": save, "Ctrl-Enter": preview }
    });
    state.editor.on("change", () => {
      if (state.loading || !state.project || state.editor.getOption("readOnly")) return;
      state.project.files[state.file] = state.editor.getValue();
      changed();
    });
  }

  function applySettings() {
    document.documentElement.dataset.theme = prefs.get("theme", "dark");
    document.documentElement.style.setProperty("--editor-size", prefs.get("font", "14") + "px");
    byId("themeSelect").value = prefs.get("theme", "dark");
    byId("fontSelect").value = prefs.get("font", "14");
    byId("wrapCheck").checked = prefs.get("wrap", "1") === "1";
    byId("numbersCheck").checked = prefs.get("numbers", "1") === "1";
    byId("fullscreenCheck").checked = prefs.get("fullscreen", "0") === "1";
    byId("glowCheck").checked = prefs.get("glow", "1") === "1";
    document.body.classList.toggle("no-glow", !byId("glowCheck").checked);
    state.editor?.setOption("lineWrapping", byId("wrapCheck").checked);
    state.editor?.setOption("lineNumbers", byId("numbersCheck").checked);
    state.editor?.refresh();
  }

  function menu(open) {
    document.body.classList.toggle("nav-open", open);
    byId("menuButton").setAttribute("aria-expanded", String(open));
    byId("projectMenu").open = false;
    explorer(false);
  }

  function explorer(open) {
    byId("explorer").classList.toggle("is-open", open);
    byId("explorerToggle").setAttribute("aria-expanded", String(open));
  }

  function collaborate() {
    show("studio");
    showTeam();
  }

  async function mount(client, user) {
    // La renovación del token vuelve a llamar aquí: no se recarga nada.
    if (state.user?.id === user.id) return;
    unmount();
    state.client = client;
    state.user = user;
    document.body.classList.add("workspace-active");
    byId("app").hidden = false;
    byId("settingsEmail").textContent = user.email || "Tu cuenta";
    window.IceSections?.mount(client, user);
    window.IceAdmin?.mount(client, user);
    startEditor();
    applySettings();
    show(prefs.get("view", "inicio"));
    status("Cargando…", "pending");
    const { data, error } = await client.from("ice_code_projects")
      .select(LIST).order("updated_at", { ascending: false });
    if (state.user?.id !== user.id) return;
    if (error) { status("No se pudieron cargar tus proyectos. Recarga la página.", "error"); return; }
    state.projects = data;
    clearInterval(state.poll);
    state.poll = setInterval(pull, 5000);
    if (!data.some((project) => project.owner_id === user.id)) { await createProject("Mi primer sitio"); return; }
    const last = prefs.get("project");
    await openProject(data.find((project) => project.id === last) || data[0]);
  }

  function unmount() {
    clearTimeout(state.timer);
    clearInterval(state.poll);
    window.IceMcp?.reset();
    window.IceSections?.reset();
    window.IceGroups?.reset();
    window.IceAdmin?.reset();
    window.IceTermux?.reset();
    window.IcePages?.reset();
    Object.assign(state, { client: null, user: null, projects: [], project: null, file: null, base: null, dirty: false });
    byId("teamDialog").hidden = true;
    byId("historyBox").hidden = true;
    byId("historyList").replaceChildren();
    byId("fileList").replaceChildren();
    byId("openTabs").replaceChildren();
    byId("topSearch").value = "";
    open.length = 0;
    folded.clear();
    menu(false);
    state.loading = true;
    state.editor?.setValue("");
    state.loading = false;
    document.body.classList.remove("workspace-active");
    byId("app").hidden = true;
  }

  for (const button of document.querySelectorAll("[data-view]")) button.addEventListener("click", () => show(button.dataset.view));
  byId("projectSelect").addEventListener("change", (event) => openProject(state.projects.find((project) => project.id === event.target.value)));
  byId("projectName").addEventListener("input", (event) => {
    state.project.name = event.target.value;
    byId("projectSelect").selectedOptions[0].textContent = event.target.value || "Sin nombre";
    renderFiles();
    changed();
  });
  for (const id of ["newProjectButton", "newTop"]) byId(id).addEventListener("click", () => {
    const name = prompt("Nombre del proyecto", "Mi sitio nuevo")?.trim().slice(0, 80);
    if (name) { show("studio"); createProject(name); }
  });
  byId("deleteProjectButton").addEventListener("click", deleteProject);
  byId("newFileButton").addEventListener("click", newFile);
  byId("renameFileButton").addEventListener("click", renameFile);
  byId("deleteFileButton").addEventListener("click", deleteFile);
  byId("historyButton").addEventListener("click", showHistory);
  byId("importInput").addEventListener("change", (event) => importFiles([...event.target.files]).then(() => { event.target.value = ""; }));
  byId("mainSelect").addEventListener("change", (event) => { state.project.main_file = event.target.value; renderFiles(); changed(); });
  byId("runButton").addEventListener("click", preview);
  byId("newTeamButton").addEventListener("click", () => {
    const name = prompt("Nombre del proyecto Team", "Proyecto en equipo")?.trim().slice(0, 80);
    if (name) createProject(name, { team: true }).then(() => state.project?.is_team && showTeam());
  });
  byId("duplicateProjectButton").addEventListener("click", () => {
    const { project } = state;
    if (project) createProject(("Copia de " + project.name).slice(0, 80), { files: { ...project.files }, main: mainFile() });
  });
  byId("teamButton").addEventListener("click", showTeam);
  byId("teamPill").addEventListener("click", showTeam);
  byId("panelCollab").addEventListener("click", collaborate);
  byId("makeTeamButton").addEventListener("click", async () => {
    const { project } = state;
    byId("teamDialog").hidden = true;
    await createProject((project.name + " (Team)").slice(0, 80), { team: true, files: { ...project.files }, main: mainFile() });
    if (state.project?.is_team) showTeam();
  });
  byId("topRun").addEventListener("click", preview);
  byId("menuButton").addEventListener("click", () => menu(!document.body.classList.contains("nav-open")));
  byId("explorerToggle").addEventListener("click", () => explorer(!byId("explorer").classList.contains("is-open")));
  byId("userButton").addEventListener("click", () => show("account"));
  byId("themeButton").addEventListener("click", () => { prefs.set("theme", prefs.get("theme", "dark") === "dark" ? "light" : "dark"); applySettings(); });
  byId("topSearch").addEventListener("input", () => { if (document.body.dataset.view === "studio" && state.project) renderFiles(); });
  // Enter: fuera del Studio, busca en la Store.
  byId("topSearch").addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || document.body.dataset.view === "studio") return;
    byId("storeSearch").value = event.target.value;
    show("store");
    byId("storeSearch").dispatchEvent(new Event("input"));
  });
  byId("teamForm").addEventListener("submit", invite);
  byId("leaveTeamButton").addEventListener("click", leaveTeam);
  byId("closeTeamButton").addEventListener("click", () => { byId("teamDialog").hidden = true; });
  for (const [box, name] of [["wrapCheck", "wrap"], ["numbersCheck", "numbers"], ["fullscreenCheck", "fullscreen"], ["glowCheck", "glow"]]) {
    byId(box).addEventListener("change", (event) => { prefs.set(name, event.target.checked ? "1" : "0"); applySettings(); });
  }
  byId("clearDataButton").addEventListener("click", () => {
    if (!confirm("¿Borrar lo que las páginas guardaron en este dispositivo?")) return;
    for (const key of Object.keys(localStorage)) if (key.startsWith("icegloo-app-storage:")) localStorage.removeItem(key);
    byId("settingsStatus").textContent = "Datos borrados.";
  });
  byId("publishButton").addEventListener("click", async () => {
    if (state.project && await save()) window.IceStore.publishDialog({ project: state.project, entry: mainFile() });
  });
  byId("apkButton").addEventListener("click", async () => {
    if (state.project && await save()) window.IceApk.open(state.project);
  });
  byId("windowsButton").addEventListener("click", async () => {
    if (state.project && await save()) window.IceApk.open(state.project, "windows");
  });
  byId("themeSelect").addEventListener("change", (event) => { prefs.set("theme", event.target.value); applySettings(); });
  byId("fontSelect").addEventListener("change", (event) => { prefs.set("font", event.target.value); applySettings(); });
  window.addEventListener("online", () => { if (state.dirty) save(); });
  window.addEventListener("beforeunload", (event) => { if (state.dirty) { save(); event.preventDefault(); } });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") save(); });
  applySettings();

  // Atrás en Android: ventana abierta → menú → explorador → sección anterior.
  window.IcePlataforma.onBack(() => {
    const dialog = document.querySelector(".overlay:not([hidden])");
    if (dialog) { dialog.hidden = true; return true; }
    if (document.body.classList.contains("nav-open") || byId("explorer").classList.contains("is-open")) { menu(false); return true; }
    if (state.user && document.body.dataset.view !== "inicio") { show("inicio"); return true; }
    return false;
  });

  window.IceCode = { mount, unmount, flushSave: save, show, openById, openTeam, get client() { return state.client; }, get user() { return state.user; } };
})();
