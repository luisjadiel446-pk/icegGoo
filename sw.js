/* La versión web dejó instalado un servicio que guardaba sus archivos en el navegador. Este lo retira. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("icegloo-shell-")) await caches.delete(name);
    await self.registration.unregister();
  })());
});
