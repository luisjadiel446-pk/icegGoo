/* Store: publicar, despublicar, descargar APK y abrir páginas publicadas. */
(() => {
  "use strict";
  const { byId, node: element, button } = window.IceUI;
  const LABELS = { web: "Página", juego: "Juego", apk: "APK", windows: "Windows" };
  const SECTIONS = { web: "Páginas", juego: "Juegos", apk: "APK", windows: "Windows" };
  // Publicaciones que se descargan en vez de abrirse en el visor. Administración las revisa antes de que se vean.
  const DOWNLOADS = ["apk", "windows"];
  const REVIEW = { pendiente: "En revisión", rechazado: "Rechazado" };
  let items = [];
  let draft = null;
  let tab = "all";
  try { tab = localStorage.getItem("icegloo-store-tab") || "all"; } catch {}

  const client = () => window.iceClient;
  const fileUrl = (path) => client().storage.from("store").getPublicUrl(path).data.publicUrl;

  async function load() {
    if (!client()) return;
    byId("storeStatus").textContent = "Cargando…";
    const { data, error } = await client().from("store_list").select("*").order("created_at", { ascending: false }).limit(200);
    if (error) { byId("storeStatus").textContent = "No se pudo cargar la Store."; return; }
    items = data;
    render();
  }

  function render() {
    const query = byId("storeSearch").value.trim().toLowerCase();
    const me = window.IceCode?.user?.id;
    const shown = items.filter((item) =>
      (tab === "all" || (tab === "mine" ? item.owner_id === me : item.category === tab)) &&
      (item.title + " " + item.description).toLowerCase().includes(query));
    for (const chip of byId("storeTabs").children) chip.classList.toggle("is-active", chip.dataset.tab === tab);
    byId("storeStatus").textContent = shown.length ? "" : "Aún no hay publicaciones aquí.";
    // En «Todos», cada apartado lleva su título.
    const groups = tab === "all" ? Object.keys(SECTIONS).map((category) => [SECTIONS[category], shown.filter((item) => item.category === category)]) : [["", shown]];
    byId("storeList").replaceChildren(...groups.flatMap(([title, list]) => list.length ? [...(title ? [element("h3", "store-section", title)] : []), ...list.map(storeCard)] : []));
  }

  function storeCard(item) {
    const me = window.IceCode?.user?.id;
    const card = element("article", "store-card");
    const picture = item.images?.[0];
    const icon = element(picture ? "img" : "span", "app-icon", picture ? undefined : item.title.trim()[0]?.toUpperCase());
    if (picture) { icon.alt = ""; icon.src = fileUrl(picture); }
    const name = element("div");
    name.append(element("span", "tag", LABELS[item.category] || item.category), element("h3", "", item.title));
    const top = element("div", "card-top");
    top.append(icon, name);
    card.append(top);
    if (REVIEW[item.review]) card.append(element("p", "muted", REVIEW[item.review] + (item.review_note ? ": " + item.review_note : ". Solo lo ves tú.")));
    if (item.version) card.append(element("small", "", "Versión " + item.version + " · "));
    if (item.description) card.append(element("p", "", item.description));
    card.append(element("small", "", `★ ${item.rating} (${item.votes}) · ${item.downloads} usos`));
    const actions = element("div", "row");
    actions.append(button(DOWNLOADS.includes(item.category) ? "Descargar" : "Abrir", "btn btn--main", () => use(item)));
    if (!DOWNLOADS.includes(item.category)) actions.append(button("Compartir", "btn", () => share(item)));
    const stars = element("select", "input");
    stars.setAttribute("aria-label", "Calificar " + item.title);
    stars.add(new Option("Calificar", ""));
    for (let n = 5; n >= 1; n -= 1) stars.add(new Option("★".repeat(n), n));
    stars.addEventListener("change", () => rate(item, Number(stars.value)));
    actions.append(stars);
    if (item.owner_id === me) actions.append(button("Despublicar", "btn btn--danger", () => unpublish(item)));
    card.append(actions);
    return card;
  }

  async function rate(item, stars) {
    if (!stars) return;
    const { error } = await client().from("store_ratings").upsert({ item_id: item.id, user_id: window.IceCode.user.id, stars });
    if (error) byId("storeStatus").textContent = "No se pudo calificar."; else load();
  }

  async function share(item) {
    const url = new URL(window.IcePlataforma.webUrl());
    url.hash = "app=" + item.id;
    try {
      await navigator.clipboard.writeText(url.href);
      byId("storeStatus").textContent = "Enlace copiado.";
    } catch { prompt("Copia el enlace", url.href); }
  }

  function use(item) {
    if (window.IceCode?.user) client().rpc("store_download", { p_id: item.id }).then(() => {});
    if (DOWNLOADS.includes(item.category)) {
      const link = element("a");
      link.href = fileUrl(item.files[0].path) + "?download=" + encodeURIComponent(item.files[0].name);
      link.click();
      return;
    }
    play(item);
  }

  // Abre el visor sin marcos. Debe llamarse desde el toque del usuario para permitir pantalla completa.
  function openViewer({ fullscreen = false, orientation = "any" } = {}) {
    byId("player").hidden = false;
    byId("playerStatus").textContent = "Abriendo…";
    // El botón atrás del teléfono cierra el visor.
    if (!history.state?.viewer) history.pushState({ viewer: true }, "");
    let always = false;
    try { always = localStorage.getItem("icegloo-fullscreen") === "1"; } catch {}
    const immersive = fullscreen || always || orientation !== "any";
    if (immersive && window.IcePlataforma.kind === "android") window.IcePlataforma.immersive(true, orientation);
    else if (immersive) {
      byId("player").requestFullscreen?.().then(() => {
        if (orientation !== "any") screen.orientation?.lock?.(orientation).catch(() => {});
      }).catch(() => {});
    }
  }

  function show({ id, files, entry }) {
    byId("playerStatus").textContent = "";
    window.IceSandbox.run(byId("playerHost"), {
      id, files, entry,
      onError: (message) => { byId("playerStatus").textContent = message; }
    });
  }

  function runPreview(app) {
    openViewer();
    show(app);
  }

  async function play(item) {
    openViewer(item);
    try {
      const files = Object.fromEntries(await Promise.all(item.files.map(async ({ name, path }) => {
        const response = await fetch(fileUrl(path));
        if (!response.ok) throw new Error(name);
        return [name, await response.text()];
      })));
      if (byId("player").hidden) return;
      show({ id: item.id, files, entry: item.main_file || item.files[0].name });
    } catch {
      byId("playerStatus").textContent = "No se pudieron descargar los archivos.";
    }
  }

  async function openFromHash() {
    const id = /^#app=([0-9a-f-]{36})$/i.exec(location.hash)?.[1];
    if (!id || !client()) return;
    const { data } = await client().from("store_items").select("*").eq("id", id).maybeSingle();
    if (data && !DOWNLOADS.includes(data.category)) use(data);
  }

  function hideViewer() {
    if (byId("player").hidden) return;
    window.IceSandbox.stop(byId("playerHost"));
    byId("player").hidden = true;
    window.IcePlataforma.immersive(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (location.hash.startsWith("#app=")) history.replaceState(null, "", location.pathname + location.search);
  }

  function closePlayer() {
    if (history.state?.viewer) history.back(); else hideViewer();
  }

  // Con proyecto publica una página; sin proyecto publica un .apk, o el .exe que compiló Studio.
  async function publishDialog({ project = null, entry = null, file = null } = {}) {
    draft = { project, entry, file, existing: null };
    byId("publishForm").reset();
    byId("publishError").textContent = "";
    byId("publishTitle").textContent = project ? "Publicar página" : /\.exe$/i.test(file?.name) ? "Publicar programa de Windows" : "Publicar APK";
    byId("apkField").hidden = Boolean(project || file);
    byId("pageOptions").hidden = !project;
    byId("publishCategory").closest("label").hidden = !project;
    byId("publishName").value = project ? project.name.slice(0, 60) : file ? file.name.replace(/\.(apk|exe)$/i, "") : "";
    byId("unpublishButton").hidden = true;
    byId("publishDialog").hidden = false;
    byId("publishSubmit").disabled = Boolean(project);
    if (!project) return;
    // Hasta saber si ya está publicado no se puede enviar: crearía un duplicado y fallaría.
    const current = draft;
    const { data, error } = await client().from("store_items").select("*").eq("project_id", project.id).maybeSingle();
    if (current !== draft) return;
    if (error) { byId("publishError").textContent = "No hay conexión. Cierra y vuelve a intentarlo."; return; }
    byId("publishSubmit").disabled = false;
    if (!data) return;
    draft.existing = data;
    byId("publishTitle").textContent = "Actualizar publicación";
    byId("publishName").value = data.title;
    byId("publishDescription").value = data.description;
    byId("publishCategory").value = data.category;
    byId("publishVersion").value = data.version || "";
    byId("publishOrientation").value = data.orientation || "any";
    byId("publishFullscreen").checked = Boolean(data.fullscreen);
    byId("unpublishButton").hidden = false;
  }

  async function submit(event) {
    event.preventDefault();
    const { project, entry, existing } = draft;
    const title = byId("publishName").value.trim();
    const apk = draft.file || byId("apkInput").files[0];
    const fail = (text) => { byId("publishError").textContent = text; };
    if (!title) return fail("Escribe un nombre.");
    // A mano solo se suben APK; el .exe llega desde la compilación.
    const windows = Boolean(draft.file) && /\.exe$/i.test(draft.file.name);
    if (!project && !windows && !/\.apk$/i.test(apk?.name || "")) return fail("Elige un archivo .apk.");
    const icon = byId("iconInput").files[0];
    if (icon && icon.size > 1024 * 1024) return fail("El icono pasa de 1 MB.");
    if (apk && apk.size > 50 * 1024 * 1024) return fail("El archivo pasa de 50 MB.");

    byId("publishSubmit").disabled = true;
    fail("Subiendo…");
    const folder = `${window.IceCode.user.id}/${crypto.randomUUID()}`;
    const uploaded = [];
    try {
      // La ruta usa un número para admitir cualquier nombre; el nombre real queda en la base.
      const sources = project
        ? [[entry, project.files[entry]], ...Object.entries(project.files).filter(([name]) => name !== entry)]
        : [[apk.name, apk]];
      for (const [index, [name, content]] of sources.entries()) {
        const path = `${folder}/${index}${project ? "" : windows ? ".exe" : ".apk"}`;
        const body = project ? new Blob([content], { type: "text/plain;charset=utf-8" }) : content;
        const options = project ? {} : { contentType: windows ? "application/vnd.microsoft.portable-executable" : "application/vnd.android.package-archive" };
        const { error } = await client().storage.from("store").upload(path, body, options);
        if (error) throw error;
        uploaded.push({ name, path });
      }
      let images = existing?.images || [];
      if (icon) {
        const path = `${folder}/icon`;
        const { error: iconError } = await client().storage.from("store").upload(path, icon, { contentType: icon.type });
        if (iconError) throw iconError;
        uploaded.push({ name: "", path });
        images = [path];
      }
      const row = {
        images, version: byId("publishVersion").value.trim(),
        orientation: project ? byId("publishOrientation").value : "any",
        fullscreen: Boolean(project) && byId("publishFullscreen").checked,
        title, description: byId("publishDescription").value.trim(),
        category: project ? byId("publishCategory").value : windows ? "windows" : "apk",
        files: uploaded.filter((file) => file.name), main_file: project ? entry : null, project_id: project?.id ?? null
      };
      const query = existing
        ? client().from("store_items").update(row).eq("id", existing.id)
        : client().from("store_items").insert(row);
      const { error } = await query.select("id").single();
      if (error) throw error;
      if (existing) await client().storage.from("store").remove([...existing.files.map((file) => file.path), ...(icon ? existing.images || [] : [])]);
      byId("publishDialog").hidden = true;
      document.querySelector('[data-view="store"]').click();
    } catch (error) {
      if (uploaded.length) await client().storage.from("store").remove(uploaded.map((file) => file.path));
      fail("No se pudo publicar: " + (error.message || "revisa la conexión"));
    } finally {
      byId("publishSubmit").disabled = false;
    }
  }

  async function unpublish(item) {
    if (!confirm(`¿Quitar "${item.title}" de la Store?`)) return;
    const { error } = await client().from("store_items").delete().eq("id", item.id);
    if (error) { byId("storeStatus").textContent = "No se pudo despublicar."; return; }
    await client().storage.from("store").remove([...item.files.map((file) => file.path), ...(item.images || [])]);
    byId("publishDialog").hidden = true;
    load();
  }

  byId("storeSearch").addEventListener("input", render);
  for (const chip of byId("storeTabs").children) chip.addEventListener("click", () => {
    tab = chip.dataset.tab;
    try { localStorage.setItem("icegloo-store-tab", tab); } catch {}
    render();
  });
  byId("uploadApkButton").addEventListener("click", () => publishDialog());
  byId("publishForm").addEventListener("submit", submit);
  byId("cancelPublishButton").addEventListener("click", () => { byId("publishDialog").hidden = true; });
  byId("unpublishButton").addEventListener("click", () => unpublish(draft.existing));
  byId("closePlayerButton").addEventListener("click", closePlayer);
  window.addEventListener("hashchange", openFromHash);
  window.addEventListener("popstate", hideViewer);

  window.IcePlataforma.onBack(() => {
    if (byId("player").hidden) return false;
    closePlayer();
    return true;
  });

  window.IceStore = { load, publishDialog, openFromHash, runPreview, open: use };
})();
