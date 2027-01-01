/* Pone el peso, la versión y la huella de lo último publicado. Los botones funcionan también sin esto. */
(async () => {
  "use strict";
  try {
    const respuesta = await fetch("https://api.github.com/repos/luisjadiel446-pk/IceGloo-App/releases/latest");
    if (!respuesta.ok) return;
    const version = await respuesta.json();
    const fecha = new Date(version.published_at).toLocaleDateString("es", { day: "numeric", month: "long", year: "numeric" });
    document.getElementById("version").textContent = `${version.name}, del ${fecha}`;
    for (const fin of [".apk", ".ipa", ".exe", ".dmg"]) {
      const archivo = version.assets.find((uno) => uno.name.endsWith(fin));
      if (!archivo) continue;
      document.querySelector(`[data-peso="${fin}"]`).textContent = Math.max(1, Math.round(archivo.size / 1e6)) + " MB";
      if (archivo.digest?.startsWith("sha256:")) document.querySelector(`[data-huella="${fin}"]`).textContent = archivo.digest.slice(7);
    }
  } catch { /* Sin conexión con GitHub se queda lo que ya está escrito. */ }
})();
