/* Pone el peso, la versión y la huella de lo último publicado. Los botones funcionan también sin esto. */
(async () => {
  "use strict";
  try {
    const respuesta = await fetch("https://api.github.com/repos/luisjadiel446-pk/IceGloo-App/releases?per_page=20");
    if (!respuesta.ok) return;
    const versiones = (await respuesta.json()).filter((una) => !una.draft).sort((a, b) => b.published_at.localeCompare(a.published_at)); // GitHub pone la beta 10 detrás de la 9
    const version = versiones[0];
    const fecha = new Date(version.published_at).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" });
    document.getElementById("version").textContent = `${version.name}, del ${fecha}`;
    for (const fin of [".apk", ".ipa", ".exe", ".dmg"]) {
      // No todas las versiones salen para todo: cada botón da la última que tenga su archivo.
      const archivo = versiones.flatMap((una) => una.assets).find((uno) => uno.name.endsWith(fin));
      if (!archivo) continue;
      for (const enlace of document.querySelectorAll(`:is(.boton, .baja)[href$="${fin}"]`)) enlace.href = archivo.browser_download_url;
      document.querySelector(`[data-peso="${fin}"]`).textContent = Math.max(1, Math.round(archivo.size / 1e6)) + " MB";
      if (archivo.digest?.startsWith("sha256:")) document.querySelector(`[data-huella="${fin}"]`).textContent = archivo.digest.slice(7);
    }
  } catch { /* Sin conexión con GitHub se queda lo que ya está escrito. */ }
})();
