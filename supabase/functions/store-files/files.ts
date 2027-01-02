// Los APK y EXE de la Store viven en R2. Lo pequeño (páginas e iconos) sigue en Supabase.
import { CAP, type R2, signed } from "./r2.ts";

export class Refused extends Error {
  status: number;
  constructor(message: string, status = 422) { super(message); this.status = status; }
}
export const TYPES: Record<string, string> = { apk: "application/vnd.android.package-archive", exe: "application/vnd.microsoft.portable-executable" };
const MAX = 50 * 1024 * 1024;
const PATH = /^[0-9a-f-]{36}\/[0-9A-Za-z-]{1,64}\/[0-9A-Za-z][0-9A-Za-z._-]{0,80}$/;
type Env = { r2: R2 | null; fetch: typeof fetch; supabase: string };

function must<T>({ data, error }: { data: T; error: any }): T {
  const why = /ICE: (.*)/.exec(error?.message ?? "");
  if (why) throw new Refused(why[1]);
  if (error) throw error;
  return data;
}

/** Borra de R2 lo que ya no usa ninguna publicación. La fila se quita después del archivo: el total nunca se queda corto. */
export async function sweep(db: any, env: Env) {
  for (const path of must<string[]>(await db.rpc("store_unused")) ?? []) {
    const gone = await env.fetch(await signed(env.r2!, "DELETE", path, 60), { method: "DELETE" }).catch(() => null);
    await gone?.body?.cancel();
    if (gone?.ok || gone?.status === 404) must(await db.from("store_files").delete().eq("path", path));
  }
}

/** Aparta el sitio y da un enlace para subir un solo archivo, de ese tamaño exacto, sin poder cambiarlo después. */
export async function prepare(db: any, env: Env, user: string, kind: unknown, size: unknown) {
  const type = typeof kind === "string" && Object.hasOwn(TYPES, kind) ? TYPES[kind] : null;
  if (!type) throw new Refused("Solo se admiten archivos .apk y .exe.");
  if (!Number.isInteger(size) || (size as number) < 1 || (size as number) > MAX) throw new Refused("El archivo está vacío o pasa de 50 MB.");
  if (!env.r2) throw new Refused("La Store no admite archivos ahora mismo. Inténtalo más tarde.", 503);
  await sweep(db, env).catch((error) => console.error("limpieza", error));
  const upload_id = crypto.randomUUID(), path = `${user}/${upload_id}/0.${kind}`;
  must(await db.rpc("store_reserve", { p_user: user, p_path: path, p_size: size, p_cap: CAP }));
  const headers = { "Content-Type": type, "If-None-Match": "*" };
  return { upload_id, path, headers, url: await signed(env.r2, "PUT", path, 900, { ...headers, "Content-Length": String(size) }) };
}

/** Tamaño real en R2, o null si no se ha subido. */
export async function uploaded(env: Env, path: string) {
  const found = await env.fetch(await signed(env.r2!, "HEAD", path, 60), { method: "HEAD" });
  if (found.status === 404) return null;
  if (!found.ok) throw new Error("R2 " + found.status);
  return Number(found.headers.get("content-length"));
}

/** Dónde se descarga un archivo de la Store. Lo que subieron las versiones antiguas sigue en Supabase. */
export async function location(db: any, env: Env, path: string, download: string | null) {
  if (!PATH.test(path)) throw new Refused("No existe ese archivo.", 404);
  const name = download?.replace(/[\u0000-\u001f"\\/]/g, "_").slice(0, 120);
  const here = must<any>(await db.from("store_files").select("path").eq("path", path).maybeSingle());
  if (!here || !env.r2) return `${env.supabase}/storage/v1/object/public/store/${path}${name ? "?download=" + encodeURIComponent(name) : ""}`;
  const query: Record<string, string> = name ? { "response-content-disposition": `attachment; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase())}` } : {};
  return await signed(env.r2, "GET", path, 300, {}, query);
}
