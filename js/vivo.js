/* Vista previa en vivo junto al editor (solo en pantallas anchas). */
window.IceLive = (() => {
  "use strict";
  const { byId } = window.IceUI;
  const wide = window.matchMedia("(min-width: 1280px)");
  let source = () => null; // devuelve { id, files, entry } del proyecto abierto
  let timer = null;

  function run() {
    clearTimeout(timer);
    const app = wide.matches && document.body.dataset.view === "studio" ? source() : null;
    if (app) window.IceSandbox.run(byId("liveBox"), app); else window.IceSandbox.stop(byId("liveBox"));
  }

  byId("liveReload").addEventListener("click", run);
  wide.addEventListener("change", run);
  return {
    from(next) { source = next; },
    run,
    // Mientras se escribe se espera a una pausa.
    soon() { clearTimeout(timer); timer = setTimeout(run, 900); }
  };
})();
