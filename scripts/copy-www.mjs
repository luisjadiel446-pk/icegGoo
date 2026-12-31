// Copia la web a la carpeta que empaqueta cada app: www/ (Android) y windows/web/ (Windows).
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Las apps no usan oauth.html (se abre en el navegador) ni sw.js (ya llevan los archivos dentro).
const WEB = ["index.html", "runner.html", "manifest.webmanifest", "js", "css", "vendor", "assets"];

for (const target of ["www", "windows/web"]) {
  const folder = path.join(root, target);
  await rm(folder, { recursive: true, force: true });
  await mkdir(folder, { recursive: true });
  for (const name of WEB) await cp(path.join(root, name), path.join(folder, name), { recursive: true });
}
console.log("Web copiada a www/ y windows/web/.");
