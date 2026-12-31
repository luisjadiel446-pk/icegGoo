/* Crea iframes aislados y conserva el localStorage de cada proyecto o app. */
window.IceSandbox = (() => {
  "use strict";
  const running = new Map();
  const key = (id) => "icegloo-app-storage:" + id;
  const read = (id) => { try { return JSON.parse(localStorage.getItem(key(id))) || {}; } catch { return {}; } };

  function run(container, { id, files, entry, onError }) {
    stop(container);
    const frame = document.createElement("iframe");
    frame.className = "sandbox-frame";
    frame.title = "Página en ejecución";
    // Nunca añadir allow-same-origin: daría acceso a la sesión de IceGloo.
    frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-popups allow-downloads allow-pointer-lock");
    frame.setAttribute("allow", "fullscreen; autoplay; gamepad");
    frame.src = "runner.html";
    container.append(frame);
    running.set(container, { frame, id, files, entry, onError });
  }

  function stop(container) {
    running.get(container)?.frame.remove();
    running.delete(container);
  }

  window.addEventListener("message", (event) => {
    if (!event.data?.ice) return;
    for (const [container, app] of running) {
      if (app.frame.contentWindow !== event.source) continue;
      const { type, data, path, message } = event.data;
      if (type === "ready") {
        event.source.postMessage({ type: "run", files: app.files, entry: app.entry, storage: read(app.id) }, "*");
      } else if (type === "storage") {
        try { localStorage.setItem(key(app.id), JSON.stringify(data)); } catch { app.onError?.("No queda espacio para guardar datos."); }
      } else if (type === "navigate") {
        run(container, { ...app, entry: path });
      } else if (type === "error") {
        app.onError?.(String(message));
      }
    }
  });

  return { run, stop };
})();
