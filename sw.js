const CACHE_NAME = "icegloo-shell-2.0.0";
const SHELL_FILES = [
  "./",
  "./index.html",
  "./oauth.html",
  "./runner.html",
  "./manifest.webmanifest",
  "./assets/icegloo-mark.svg",
  "./css/base.css",
  "./css/acceso.css",
  "./css/app.css",
  "./vendor/supabase.js",
  "./vendor/codemirror.js",
  "./vendor/codemirror.css",
  "./js/admin.js",
  "./js/apk.js",
  "./js/app.js",
  "./js/paginas.js",
  "./js/termux.js",
  "./js/vivo.js",
  "./js/conectores.js",
  "./js/config.js",
  "./js/grupos.js",
  "./js/ice-code.js",
  "./js/mcp.js",
  "./js/oauth.js",
  "./js/plataforma.js",
  "./js/runner.js",
  "./js/sandbox.js",
  "./js/secciones.js",
  "./js/store.js",
  "./js/ui.js",
  "./assets/icegloo-icon-192.png",
  "./assets/icegloo-icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE_NAME).map((name) => caches.delete(name))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        // La portada solo sustituye a páginas: nunca a un script o una imagen que falte.
        return request.mode === "navigate" ? caches.match("./index.html") : Response.error();
      })
  );
});

