/* Guías y atajos de la sección Conectores: cómo conectar cada IA y la terminal. */
(() => {
  "use strict";
  const { byId, node } = window.IceUI;
  const url = byId("linkUrl").value;

  // Iniciales y un color fijo por nombre (sin logotipos de terceros).
  const COLORS = { claude: "#b4593a", gemini: "#2f6fd6", chatgpt: "#14805f", openai: "#14805f", anthropic: "#b4593a", codex: "#444b5c", terminal: "#23202e" };
  function avatar(name) {
    const lower = String(name).toLowerCase();
    const element = node("span", "logo", lower.includes("terminal") ? ">_" : String(name).trim().slice(0, 1).toUpperCase() || "?");
    element.style.background = Object.entries(COLORS).find(([key]) => lower.includes(key))?.[1] ?? "";
    element.setAttribute("aria-hidden", "true");
    return element;
  }

  // Un comando o texto con su botón para copiarlo.
  function code(text) {
    const box = node("div", "code");
    const copy = node("button", "btn", "Copiar");
    copy.type = "button";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(text); copy.textContent = "Copiado"; }
      catch { prompt("Copia el texto", text); return; }
      setTimeout(() => { copy.textContent = "Copiar"; }, 1500);
    });
    box.append(node("code", "", text), copy);
    return box;
  }

  const steps = (list) => list.map(([text, command]) => {
    const item = node("li", "", text);
    if (command) item.append(code(command));
    return item;
  });

  const SIGN_IN = "Inicia sesión en IceGloo cuando te lo pida y elige los permisos.";
  const GUIDES = [
    { name: "Claude", detail: "App y web", open: "https://claude.ai/customize/connectors", steps: [
      ["Abre Conectores en Claude y toca «Add» → «Add custom connector».", null],
      ["Pega esta dirección:", url], [SIGN_IN],
      ["En un chat, activa IceGloo desde el botón +."]], note: "El plan gratis de Claude solo admite un conector propio." },
    { name: "ChatGPT", detail: "Web", open: "https://chatgpt.com/", steps: [
      ["En ChatGPT web abre «Plugins», toca + y elige «Add custom MCP server»."],
      ["Pega esta dirección:", url], [SIGN_IN]], note: "Los menús cambian y no todos los planes lo permiten. Si no aparece, busca «Developer mode» en los ajustes." },
    { name: "Claude Code", detail: "Terminal", steps: [
      ["Añade IceGloo:", `claude mcp add --transport http --scope user icegloo ${url}`],
      ["Abre Claude Code, escribe este comando y entra en icegloo:", "/mcp"], [SIGN_IN]] },
    { name: "Gemini CLI", detail: "Terminal", steps: [
      ["Añade IceGloo:", `gemini mcp add --transport http --scope user icegloo ${url}`],
      ["Abre Gemini CLI y escribe:", "/mcp auth icegloo"], [SIGN_IN]] },
    { name: "Codex CLI", detail: "Terminal", steps: [
      ["Añade IceGloo:", `codex mcp add icegloo --url ${url}`],
      ["Inicia sesión:", "codex mcp login icegloo"], [SIGN_IN]] },
    { name: "Otra app", detail: "Cursor y más", steps: [
      ["Busca «MCP» en los ajustes de tu app y añade un servidor remoto (Streamable HTTP, con OAuth)."],
      ["Si pide la dirección:", url],
      ["Si pide un archivo de configuración:", JSON.stringify({ mcpServers: { icegloo: { url } } }, null, 2)], [SIGN_IN]] },
  ];

  function show(guide, tile) {
    const panel = byId("guidePanel");
    const open = tile.getAttribute("aria-expanded") !== "true";
    for (const other of byId("guideTiles").children) other.setAttribute("aria-expanded", "false");
    panel.hidden = !open;
    if (!open) return;
    tile.setAttribute("aria-expanded", "true");
    const list = node("ol", "steps");
    list.append(...steps(guide.steps));
    panel.replaceChildren(node("h3", "", "Conectar " + guide.name), list);
    if (guide.note) panel.append(node("p", "muted", guide.note));
    if (guide.open) {
      const link = node("a", "btn btn--main", `Abrir ${guide.name} ↗`);
      link.href = guide.open;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      panel.append(link);
    }
  }

  byId("guideTiles").append(...GUIDES.map((guide) => {
    const tile = node("button", "tile");
    tile.type = "button";
    tile.setAttribute("aria-expanded", "false");
    const label = node("span");
    label.append(node("strong", "", guide.name), node("small", "", guide.detail));
    tile.append(avatar(guide.name), label);
    tile.addEventListener("click", () => show(guide, tile));
    return tile;
  }));

  // El nombre va entre comillas simples para que la terminal no lo interprete.
  const quote = (text) => "'" + text.replace(/[\u0000-\u001f\u007f]/g, " ").replaceAll("'", "'\\''") + "'";

  function terminal(name) {
    // Misma regla que usa «icegloo clone» para nombrar la carpeta.
    const folder = name?.replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/^\.+/, "").trim();
    byId("termSteps").replaceChildren(...steps([
      ["Instala Node. En Termux:", "pkg install nodejs-lts"],
      ["En Windows (PowerShell; después abre otra ventana):", "winget install OpenJS.NodeJS.LTS"],
      ["Instala IceGloo. En Termux o Linux:", "curl -fsSL https://raw.githubusercontent.com/luisjadiel446-pk/icegGoo/main/cli/instalar.sh | sh"],
      ["En Windows:", "irm https://raw.githubusercontent.com/luisjadiel446-pk/icegGoo/main/cli/instalar.ps1 | iex"],
      ["Abre el servidor y déjalo abierto. Autorizas a cada IA una vez, desde Termux en IceGloo o escribiéndole el código:", "icegloo servir"],
      ["Opcional, para trabajar con los archivos del proyecto en tu equipo:", "icegloo clone " + (name ? quote(name) : "NOMBRE")],
      [folder ? "Entra en la carpeta que se creó:" : "Entra en la carpeta que se creó (mira su nombre con ls):", "cd " + (folder ? quote(folder) : "CARPETA")],
      ["Si prefieres aprobar cada comando:", "icegloo terminal --web"],
    ]));
  }

  byId("termMore").append(...[
    ["Ver tus proyectos", "icegloo list"], ["Traer cambios de la web", "icegloo pull"], ["Ver qué cambiaste", "icegloo status"],
    ["Subir tus cambios", "icegloo push"], ["Leer el chat del equipo", "icegloo chat"], ["Permiso para publicar", "icegloo login --publicar"],
    ["Publicar un APK", 'icegloo apk app.apk "Título"'], ["Cerrar sesión", "icegloo logout"],
  ].flatMap(([label, command]) => {
    const value = node("dd");
    value.append(code(command));
    return [node("dt", "", label), value];
  }));

  const KEYS = {
    gemini: "https://aistudio.google.com/apikey", openai: "https://platform.openai.com/api-keys",
    anthropic: "https://console.anthropic.com/settings/keys", openrouter: "https://openrouter.ai/keys", groq: "https://console.groq.com/keys",
  };
  const PROVIDERS = [["anthropic", "Anthropic"], ["openai", "OpenAI"], ["gemini", "Gemini"], ["openrouter", "OpenRouter"], ["groq", "Groq"]];
  // Tarjetas de proveedores: dicen cuáles tienes y llevan al formulario ya elegido.
  function providers(connected = []) {
    byId("providers").replaceChildren(...PROVIDERS.map(([id, name]) => {
      const card = node("button", "provider");
      card.type = "button";
      const on = connected.includes(id);
      const state = node("small", "", on ? "● Conectada" : "Añadir clave →");
      if (on) state.dataset.on = "";
      card.append(avatar(name), node("strong", "", name), state);
      card.addEventListener("click", () => {
        byId("agentProvider").value = id;
        byId("agentProvider").dispatchEvent(new Event("change"));
        byId("agentBox").scrollIntoView({ behavior: "smooth", block: "center" });
        byId("agentKey").focus({ preventScroll: true });
      });
      return card;
    }));
  }
  providers();
  const keyLink = () => { byId("agentKeyLink").href = KEYS[byId("agentProvider").value]; };
  byId("agentProvider").addEventListener("change", keyLink);

  function reset() {
    terminal();
    byId("guidePanel").hidden = true;
    for (const tile of byId("guideTiles").children) tile.setAttribute("aria-expanded", "false");
    setTimeout(keyLink);
  }
  reset();

  window.IceGuides = { avatar, providers, project: terminal, reset };
})();
