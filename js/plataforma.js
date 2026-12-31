/* Dónde se está ejecutando IceGloo (web, Android o Windows) y lo que cada sistema hace a su manera.
   Es el único archivo que habla con el código nativo:
   - Android: plugin "IceApp" (android/app/src/main/java/com/icegloo/app).
   - Windows: mensajes de WebView2 (windows/Ventana.cs). */
window.IcePlataforma = (() => {
  "use strict";
  const { version, siteUrl } = window.ICEGLOO_CONFIG;
  const android = window.Capacitor?.getPlatform?.() === "android";
  const windows = !android && Boolean(window.chrome?.webview);
  const kind = android ? "android" : windows ? "windows" : "web";
  const native = kind !== "web";
  document.documentElement.dataset.platform = kind;

  const call = (method, options = {}) => android
    ? window.Capacitor.nativePromise("IceApp", method, options)
    : Promise.resolve(window.chrome.webview.postMessage({ method, ...options }));

  // ---- Volver del navegador con la sesión: icegloo://login?code=… ----
  const CODE = /^[\w-]{8,256}$/;
  let onLogin = null;
  let waiting = null;
  function receive(address) {
    let url;
    try { url = new URL(address); } catch { return; }
    if (url.protocol !== "icegloo:" || !/^\/*login\/?$/.test(url.host + url.pathname)) return;
    const code = url.searchParams.get("code");
    const result = CODE.test(code ?? "") ? { code } : { error: true };
    if (onLogin) onLogin(result); else waiting = result;
  }

  // ---- Botón atrás: cierra lo que esté abierto; si no hay nada, Android minimiza la app. ----
  const closers = [];
  const back = () => closers.some((close) => close());

  // ---- Versiones nuevas ----
  const newer = (a, b) => {
    const [x, y] = [a, b].map((value) => String(value).split(".").map(Number));
    for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  // La última versión publicada en GitHub: { version, android, windows } con los enlaces de descarga.
  let releasing = null;
  const release = () => releasing ??= (async () => {
    try {
      const response = await fetch("https://api.github.com/repos/luisjadiel446-pk/icegGoo/releases/latest");
      if (!response.ok) return null;
      const { tag_name: tag, assets } = await response.json();
      const link = (name) => assets.find((asset) => asset.name === name)?.browser_download_url;
      return { version: tag.replace(/^v/, ""), android: link("IceGloo.apk"), windows: link("IceGloo-Setup.exe") };
    } catch { return null; }
  })();
  async function update() {
    const latest = native ? await release() : null;
    return latest?.[kind] && newer(latest.version, version) ? { version: latest.version, url: latest[kind] } : null;
  }

  return {
    kind, native, version, back, release, update, newer,
    // Los enlaces que se comparten o llegan por correo siempre apuntan a la web.
    webUrl: () => native ? siteUrl : location.origin + location.pathname,
    open: (url) => native ? call("open", { url }) : void window.open(url, "_blank", "noopener"),
    // Pantalla completa real en Android: el WebView no la ofrece a las páginas.
    immersive: (on, orientation = "any") => { if (android) call("immersive", { on, orientation }).catch(() => {}); },
    onBack: (close) => { closers.push(close); },
    listenLogin(handler) {
      onLogin = handler;
      if (waiting) { handler(waiting); waiting = null; }
      if (native) call("ready").then((result) => { if (result?.url) receive(result.url); }).catch(() => {});
    },
    receive
  };
})();
