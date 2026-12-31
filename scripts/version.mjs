// Copia la versión de package.json a todo lo que la necesita. Uso: npm run version:sync
import { readFile, writeFile } from "node:fs/promises";
const file = (name) => new URL("../" + name, import.meta.url);
const { version } = JSON.parse(await readFile(file("package.json"), "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("La versión debe ser como 2.0.0");
const edit = async (name, find, text) => {
  const before = await readFile(file(name), "utf8");
  if (!find.test(before)) throw new Error("No encuentro la versión en " + name);
  await writeFile(file(name), before.replace(find, text));
};
await edit("js/config.js", /version: "[^"]*"/, `version: "${version}"`);
await edit("sw.js", /icegloo-shell-[^"]*"/, `icegloo-shell-${version}"`);
console.log("Versión " + version);
