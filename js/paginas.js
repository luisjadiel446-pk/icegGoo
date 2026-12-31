/* Inicio, Colaborar, Analíticas, Historial y las piezas de la Biblioteca. Todo sale de la base de datos. */
(() => {
  "use strict";
  const { byId, node, button } = window.IceUI;
  const db = (table) => window.iceClient.from(table);
  const me = () => window.IceCode.user;
  const go = (view) => window.IceCode.show(view);
  const day = (value) => new Date(value).toLocaleDateString("es", { day: "numeric", month: "short" });
  const when = (value) => new Date(value).toLocaleString("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const number = (value) => Number(value).toLocaleString("es");

  // ---- Piezas ----
  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    svg.setAttribute("class", "ni");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  function box(title, ...content) {
    const element = node("section", "box");
    element.append(node("h3", "", title), ...content);
    return element;
  }
  function wrap(className, ...content) {
    const element = node("div", className);
    element.append(...content);
    return element;
  }
  function header(title, detail, ...actions) {
    const element = node("header", "page-head");
    const row = wrap("row", ...actions);
    row.style.margin = 0;
    element.append(wrap("", node("h2", "", title), node("p", "muted", detail)), row);
    return element;
  }
  function stat(label, value, detail, view) {
    const element = view ? button("", "stat", () => go(view)) : node("div", "stat");
    element.append(node("small", "", label), node("strong", "", value), node("span", "", detail));
    return element;
  }
  function table(heads, rows) {
    const element = node("table", "table");
    const cell = (tag, content, index) => {
      const item = node(tag, index && index < heads.length - 1 ? "extra" : "");
      item.append(content);
      return item;
    };
    const line = (tag, cells) => { const row = node("tr"); row.append(...cells.map((content, index) => cell(tag, content, index))); return row; };
    const top = node("thead");
    top.append(line("th", heads));
    const body = node("tbody");
    body.append(...rows.map((cells) => line("td", cells)));
    element.append(top, body);
    return element;
  }
  const empty = (text) => node("p", "muted", text);
  const link = (text, action) => button(text, "link", action);

  // Todas las consultas a la vez; si alguna falla, falla la pantalla entera con un aviso.
  async function all(...queries) {
    const results = await Promise.all(queries);
    for (const { error } of results) if (error) throw error;
    return results.map((result) => result.data);
  }

  const projectList = () => db("ice_code_projects").select("id, name, owner_id, is_team, updated_at").order("updated_at", { ascending: false });
  const versions = (count) => db("ice_file_versions").select("id, project_id, path, saved_by, by_ai, created_at").order("id", { ascending: false }).limit(count);
  const people = async (ids) => {
    const list = [...new Set(ids.filter(Boolean))];
    if (!list.length) return new Map();
    const [rows] = await all(db("ice_profiles").select("user_id, username").in("user_id", list));
    return new Map(rows.map((row) => [row.user_id, row.username]));
  };
  function changes(rows, projects, names) {
    const list = node("ul", "timeline");
    list.append(...rows.map((row) => {
      const item = node("li");
      const project = projects.find((one) => one.id === row.project_id);
      const who = row.by_ai ? "Una IA" : row.saved_by === me().id ? "Tú" : names.get(row.saved_by) ?? "Alguien";
      item.append(link(row.path, () => window.IceCode.openById(row.project_id)), node("small", "", `${project?.name ?? "Proyecto"} · ${who} · ${when(row.created_at)}`));
      return item;
    }));
    return list;
  }

  // ---- Pantallas ----
  const pages = {
    async inicio() {
      const [projects, items, members, tokens, agents, log] = await all(
        projectList(),
        db("store_items").select("id").eq("owner_id", me().id),
        db("ice_code_members").select("email"),
        db("mcp_tokens").select("client_id, client_name").gt("expires_at", new Date().toISOString()),
        db("team_agents").select("provider, model, last_error"),
        versions(6));
      const names = await people(log.map((row) => row.saved_by));
      const mine = me().email?.toLowerCase();
      const others = new Set(members.map((row) => row.email).filter((email) => email !== mine)).size;
      const apps = [...new Set(tokens.map((row) => row.client_name || "IA"))];
      const ai = [...apps.map((name) => [name, "Conectada por MCP"]), ...agents.map((agent) => [agent.model, agent.last_error ? "Error: revisa su clave" : agent.provider])];

      const recent = projects.length ? table(["Proyecto", "Tipo", "Cambiado"], projects.slice(0, 7).map((project) => [
        link(project.name, () => window.IceCode.openById(project.id)),
        node("span", "tag", project.is_team ? "Team" : project.owner_id === me().id ? "Mío" : "De un grupo"), day(project.updated_at)])) : empty("Crea tu primer proyecto con «Nuevo proyecto».");
      const list = node("ul", "plain-list");
      list.append(...ai.map(([name, detail]) => { const row = node("li"); row.append(window.IceGuides.avatar(name), wrap("", node("strong", "", name), node("div", "muted", detail))); return row; }));
      const shortcuts = wrap("shortcuts", ...[["store", "Publicar en la Store"], ["chat", "Chat IA"], ["termux", "Aprobar comandos"], ["mcp", "Conectar una IA"], ["groups", "Mis grupos"], ["analytics", "Analíticas"]].map(([view, text]) => {
        const element = button("", "", () => go(view));
        element.append(icon(view), text);
        return element;
      }));
      return [
        header("Hola, " + (byId("userName").textContent.replace("…", "") || "de nuevo"), "Esto es lo que hay en tu espacio."),
        wrap("stats",
          stat("Proyectos", number(projects.length), "Abrir Studio →", "studio"),
          stat("Publicaciones", number(items.length), "Ver la Store →", "store"),
          stat("Colaboradores", number(others), "Ver equipos →", "team"),
          stat("IA conectadas", number(ai.length), "Conectores →", "mcp")),
        wrap("cols", box("Proyectos recientes", recent), box("Accesos rápidos", shortcuts)),
        wrap("cols", box("Últimos cambios", log.length ? changes(log, projects, names) : empty("Aquí saldrán los archivos que cambies tú, tu equipo o tus IA.")),
          box("Tus IA", ai.length ? list : empty("Todavía no has conectado ninguna."))),
      ];
    },

    async team() {
      const [projects, members] = await all(projectList(), db("ice_code_members").select("project_id, email").order("email"));
      const teams = projects.filter((project) => project.is_team);
      const grid = wrap("store-grid", ...teams.map((project) => {
        const card = node("article", "store-card");
        const list = node("ul", "plain-list");
        const invited = members.filter((row) => row.project_id === project.id);
        list.append(...invited.map((row) => node("li", "", row.email)));
        card.append(node("span", "tag", project.owner_id === me().id ? "Mío" : "Invitado"), node("h3", "", project.name), invited.length ? list : empty("Sin invitados todavía."),
          wrap("row", button("Abrir", "btn btn--main", () => window.IceCode.openById(project.id)), button(project.owner_id === me().id ? "Invitar" : "Equipo", "btn", () => window.IceCode.openTeam(project.id))));
        return card;
      }));
      return [
        header("Colaborar", "Proyectos Team: todos editan los mismos archivos.", button("+ Proyecto Team", "btn btn--main", () => { go("studio"); byId("newTeamButton").click(); }), button("Grupos", "btn", () => go("groups"))),
        teams.length ? grid : box("Aún no tienes proyectos Team", empty("Crea uno e invita a otras personas por su correo.")),
      ];
    },

    async analytics() {
      const [items, uses] = await all(db("store_list").select("id, title, category, downloads, rating, votes").eq("owner_id", me().id), window.iceClient.rpc("store_daily"));
      const total = items.reduce((sum, item) => sum + item.downloads, 0);
      const votes = items.reduce((sum, item) => sum + item.votes, 0);
      const rating = votes ? items.reduce((sum, item) => sum + item.rating * item.votes, 0) / votes : 0;
      const today = new Date().toISOString().slice(0, 10);
      const days = Array.from({ length: 30 }, (_, index) => new Date(Date.parse(today) - (29 - index) * 86_400_000).toISOString().slice(0, 10));
      const byDay = new Map(days.map((date) => [date, 0]));
      for (const row of uses) if (byDay.has(row.day)) byDay.set(row.day, byDay.get(row.day) + row.uses);
      const month = [...byDay.values()].reduce((sum, value) => sum + value, 0);
      const top = Math.max(1, ...byDay.values());

      const label = (date) => new Date(date + "T12:00:00").toLocaleDateString("es", { day: "numeric", month: "short" });
      const detail = node("strong", "", month ? "Toca un día para ver sus usos" : "Sin usos en los últimos 30 días");
      detail.setAttribute("role", "status");
      const chart = wrap("chart", ...[...byDay].map(([date, value]) => {
        const text = `${label(date)}: ${value} ${value === 1 ? "uso" : "usos"}`;
        const tell = () => { detail.textContent = text; };
        const column = button("", "", tell);
        column.setAttribute("aria-label", text);
        column.addEventListener("mouseenter", tell);
        column.addEventListener("focus", tell);
        const bar = node("i");
        bar.style.setProperty("--h", value / top * 100 + "%");
        column.append(bar);
        return column;
      }));
      const foot = node("p", "chart-foot");
      foot.append(node("span", "", label(days[0])), detail, node("span", "", "Hoy"));
      const most = Math.max(1, ...items.map((item) => item.downloads));
      const bars = wrap("bars", ...[...items].sort((a, b) => b.downloads - a.downloads).slice(0, 10).map((item) => {
        const bar = node("i");
        bar.style.setProperty("--w", item.downloads / most * 100 + "%");
        return wrap("", node("span", "", item.title), node("strong", "", number(item.downloads)), bar);
      }));
      return [
        header("Analíticas", "Cómo se usan tus publicaciones. Cada persona cuenta una vez al día."),
        wrap("stats", stat("Usos en total", number(total), "Desde el principio"), stat("Últimos 30 días", number(month), "Usos"),
          stat("Publicaciones", number(items.length), "Visibles en la Store"), stat("Valoración", votes ? "★ " + rating.toFixed(1) : "—", `${number(votes)} ${votes === 1 ? "voto" : "votos"}`)),
        wrap("cols", box("Usos por día", chart, foot), box("Por publicación", items.length ? bars : empty("Publica algo desde Studio para verlo aquí."))),
      ];
    },

    async history() {
      const [projects, log] = await all(projectList(), versions(100));
      const names = await people(log.map((row) => row.saved_by));
      const body = node("div");
      const paint = (id) => {
        const rows = log.filter((row) => !id || row.project_id === id);
        body.replaceChildren(rows.length ? changes(rows, projects, names) : empty("Sin cambios guardados todavía."));
      };
      const pick = node("select", "input");
      pick.setAttribute("aria-label", "Proyecto");
      pick.append(new Option("Todos los proyectos", ""), ...projects.map((project) => new Option(project.name, project.id)));
      pick.addEventListener("change", () => paint(pick.value));
      paint("");
      return [header("Historial", "Las últimas 100 versiones guardadas. Para restaurar una, abre el archivo en Studio → Historial.", pick), box("Cambios", body)];
    }
  };

  let run = 0;
  async function show(view) {
    const turn = ++run;
    if (!pages[view] || !window.IceCode?.user) return;
    const root = byId(view + "View");
    if (!root.children.length) root.replaceChildren(empty("Cargando…"));
    try {
      const content = await pages[view]();
      if (turn === run) root.replaceChildren(...content);
    } catch (error) {
      if (turn !== run) return;
      console.error(error);
      root.replaceChildren(empty("No se pudo cargar. Revisa la conexión."), button("Reintentar", "btn", () => show(view)));
    }
  }

  // ---- Piezas para copiar ----
  const SNIPPETS = [
    ["Botón con brillo", `<button class="brillo">Comenzar</button>`, `.brillo { padding: 12px 22px; border: 0; border-radius: 10px; background: #38bdf8; color: #04121c; font: 700 16px system-ui; box-shadow: 0 0 22px #38bdf866; cursor: pointer; transition: transform .2s; }
.brillo:hover { transform: translateY(-2px); }`],
    ["Tarjeta con luz", `<div class="luz"><p>Mi tarjeta</p></div>`, `.luz { position: relative; overflow: hidden; padding: 2px; border-radius: 14px; background: #252a33; font: 16px system-ui; }
.luz::before { content: ""; position: absolute; inset: -100%; background: conic-gradient(#38bdf8, transparent 25% 75%, #38bdf8); animation: luz 6s linear infinite; }
.luz p { position: relative; margin: 0; padding: 18px 26px; border-radius: 12px; background: #14171c; color: #f3f6fc; }
@keyframes luz { to { transform: rotate(1turn); } }`],
    ["Título que aparece", `<h1 class="aparece">Hola, mundo</h1>`, `.aparece { margin: 0; color: #38bdf8; font: 800 24px system-ui; animation: aparece 3s infinite alternate; }
@keyframes aparece { from { opacity: 0; filter: blur(10px); } 60%, to { opacity: 1; filter: none; } }`],
    ["Cargando", `<div class="cargando"></div>`, `.cargando { width: 34px; height: 34px; border: 4px solid #252a33; border-top-color: #38bdf8; border-radius: 50%; animation: gira 1s linear infinite; }
@keyframes gira { to { transform: rotate(1turn); } }`],
  ];
  byId("snippets").append(...SNIPPETS.map(([name, html, css]) => {
    const note = node("small", "", "Copiar");
    const card = button("", "snippet", async () => {
      const text = `<style>\n${css}\n</style>\n${html}\n`;
      try { await navigator.clipboard.writeText(text); note.textContent = "Copiado"; } catch { window.prompt("Copia el código", text); }
    });
    const stage = node("div");
    const inner = stage.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(":host { display: grid !important; place-items: center; }\n" + css);
    inner.adoptedStyleSheets = [sheet];
    inner.innerHTML = html;
    card.append(stage, node("strong", "", name), note);
    return card;
  }));

  window.IcePages = {
    show,
    reset() { run += 1; for (const view of Object.keys(pages)) byId(view + "View").replaceChildren(); }
  };
})();
