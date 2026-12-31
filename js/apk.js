/* Studio: crear un APK del proyecto abierto y descargarlo cuando esté listo. */
(() => {
  "use strict";

  const { byId, node, button, edge } = window.IceUI;
  const STATUS = { compilando: "Compilando…", listo: "Listo", error: "Falló (no gasta cupo)" };
  let project = null, timer = null;
  const api = async (body) => (await edge("apk-build", body)).result;

  const say = (text, error = false) => {
    byId("apkStatus").textContent = text;
    byId("apkStatus").classList.toggle("error", error);
  };

  async function refresh() {
    clearTimeout(timer);
    if (byId("apkDialog").hidden) return;
    let builds;
    try { builds = await api({ action: "list" }); }
    catch (error) { return say(error.message, true); }
    byId("apkList").replaceChildren(...builds.map((build) => {
      const item = node("li");
      item.append(node("span", "", `${build.title} · ${STATUS[build.status]}`));
      if (build.status === "listo") item.append(
        button("Descargar", "btn btn--main", () => download(build.id)),
        button("Publicar en la Store", "btn", () => publish(build.id)));
      return item;
    }));
    if (builds.some((build) => build.status === "compilando")) timer = setTimeout(refresh, 10_000);
  }

  async function download(id) {
    try {
      const file = await api({ action: "download", id });
      const link = document.createElement("a");
      link.href = file.url;
      link.download = file.name;
      link.click();
    } catch (error) { say(error.message, true); }
  }

  async function publish(id) {
    try {
      say("Preparando…");
      const found = await api({ action: "download", id });
      const response = await fetch(found.url);
      if (!response.ok) throw new Error("No se pudo descargar el APK.");
      const file = new File([await response.blob()], found.name, { type: "application/vnd.android.package-archive" });
      byId("apkDialog").hidden = true;
      clearTimeout(timer);
      window.IceStore.publishDialog({ file });
    } catch (error) { say(error.message, true); }
  }

  const base64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("No se pudo leer el icono."));
    reader.readAsDataURL(file);
  });

  async function submit(event) {
    event.preventDefault();
    const title = byId("apkName").value.trim();
    const icon = byId("apkIcon").files[0];
    if (!title) return say("Escribe un nombre.", true);
    if (icon && (icon.type !== "image/png" || icon.size > 500 * 1024)) return say("El icono debe ser PNG de máximo 500 KB.", true);
    byId("apkSubmit").disabled = true;
    say("Enviando…");
    try {
      await api({ action: "build", project_id: project.id, title, ...(icon ? { icon: await base64(icon) } : {}) });
      say("En marcha. Tarda unos minutos; puedes cerrar esta ventana.");
      await refresh();
    } catch (error) { say(error.message, true); }
    finally { byId("apkSubmit").disabled = false; }
  }

  function open(current) {
    project = current;
    byId("apkForm").reset();
    byId("apkName").value = project.name.slice(0, 30);
    say("");
    byId("apkDialog").hidden = false;
    refresh();
  }

  byId("apkForm").addEventListener("submit", submit);
  byId("apkClose").addEventListener("click", () => { byId("apkDialog").hidden = true; clearTimeout(timer); });

  window.IceApk = { open };
})();
