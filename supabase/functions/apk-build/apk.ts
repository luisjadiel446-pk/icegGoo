// Pide compilar un proyecto como APK o programa de Windows y entrega el trabajo al compilador (repositorio privado).
export class Refused extends Error {
  status: number;
  constructor(message: string, status = 422) { super(message); this.status = status; }
}

export type Env = { fetch: typeof fetch; githubToken: string; repo: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BUCKET = "apk-builds";
const PLATFORMS = {
  apk: { ext: ".apk", workflow: "build.yml" },
  windows: { ext: ".exe", workflow: "windows.yml" },
} as const;
const kind = (value: unknown): keyof typeof PLATFORMS => value === "windows" ? "windows" : "apk";

function must<T>({ data, error }: { data: T; error: any }): T {
  if (error) throw error;
  return data;
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
const safe = (name: string) => name.length <= 80 && /^[\w. /-]+$/.test(name) && !name.split("/").some((part) => !part.trim() || part.startsWith("."));

function iconBytes(value: unknown) {
  if (typeof value !== "string" || value.length > 700_000) throw new Refused("El icono pasa de 500 KB.");
  let bytes: Uint8Array;
  try { bytes = Uint8Array.from(atob(value), (c) => c.charCodeAt(0)); } catch { throw new Refused("Icono no válido."); }
  if (![0x89, 0x50, 0x4e, 0x47].every((byte, i) => bytes[i] === byte)) throw new Refused("El icono debe ser una imagen PNG.");
  return bytes;
}

// Lo que llama el compilador: se identifica con el token de un solo trabajo.
async function worker(db: any, body: any) {
  if (!UUID.test(String(body.id)) || !/^[0-9a-f]{64}$/.test(String(body.token))) throw new Refused("No permitido.", 401);
  const row = must<any>(await db.from("ice_apk_builds").select("id,user_id,project_id,status,job,token_hash,created_at,platform").eq("id", body.id).maybeSingle());
  if (!row || row.status !== "compilando" || row.token_hash !== await sha256(body.token)) throw new Refused("No permitido.", 401);
  const { ext } = PLATFORMS[kind(row.platform)];
  const path = `${row.user_id}/${row.id}${ext}`;
  if (body.action === "job") {
    const storage = db.storage.from(BUCKET);
    const upload = must<any>(await storage.createSignedUploadUrl(path, { upsert: true }));
    if (row.job.icon && !String(row.job.icon).startsWith(row.user_id + "/")) throw new Refused("Icono no válido.");
    const icon_url = row.job.icon ? must<any>(await storage.createSignedUrl(row.job.icon, 600)).signedUrl : null;
    const { icon: _, ...job } = row.job;
    return { ...job, icon_url, upload_url: upload.signedUrl };
  }
  let ok = body.ok === true;
  if (ok) ok = must<any>(await db.storage.from(BUCKET).list(row.user_id, { search: row.id + ext })).length > 0;
  if (row.job.icon) await db.storage.from(BUCKET).remove([row.job.icon]);
  must(await db.from("ice_apk_builds").update({ status: ok ? "listo" : "error", job: null, token_hash: null }).eq("id", row.id));
  return { ok };
}

export async function run(db: any, env: Env, jwt: string, body: any) {
  if (body?.action === "job" || body?.action === "done") return worker(db, body);
  const { data, error } = jwt ? await db.auth.getUser(jwt) : { data: null, error: true };
  const user = data?.user?.id;
  if (error || !user) throw new Refused("Inicia sesión en IceGloo.", 401);

  if (body?.action === "list") {
    const rows = must<any[]>(await db.from("ice_apk_builds").select("id,title,status,created_at,platform").eq("user_id", user).order("created_at", { ascending: false }).limit(10));
    const old = Date.now() - 30 * 60_000;
    return rows.map((row) => row.status === "compilando" && Date.parse(row.created_at) < old ? { ...row, status: "error" } : row);
  }
  if (body?.action === "download") {
    if (!UUID.test(String(body.id))) throw new Refused("No existe.", 404);
    const row = must<any>(await db.from("ice_apk_builds").select("id,title,status,platform").eq("id", body.id).eq("user_id", user).maybeSingle());
    if (row?.status !== "listo") throw new Refused("No existe.", 404);
    const { ext } = PLATFORMS[kind(row.platform)];
    const name = (row.title.replace(/[^\w -]/g, "").trim() || "app") + ext;
    const link = must<any>(await db.storage.from(BUCKET).createSignedUrl(`${user}/${row.id}${ext}`, 600, { download: name }));
    return { url: link.signedUrl, name };
  }
  if (body?.action !== "build") throw new Refused("Acción desconocida.", 400);

  if (!env.githubToken) throw new Refused("El compilador todavía no está configurado.", 503);
  const platform = kind(body.platform);
  const title = String(body.title ?? "").replace(/\p{C}/gu, "").trim();
  if (!title || title.length > 30) throw new Refused("El nombre debe tener de 1 a 30 caracteres.");
  if (!UUID.test(String(body.project_id))) throw new Refused("Proyecto no válido.");
  const project = must<any>(await db.from("ice_code_projects").select("id,files,main_file").eq("id", body.project_id).eq("owner_id", user).maybeSingle());
  if (!project) throw new Refused("Solo el dueño del proyecto puede compilarlo.", 403);
  const entries = Object.entries(project.files ?? {});
  if (entries.some(([name, content]) => !safe(name) || typeof content !== "string")) throw new Refused("Hay archivos con nombres no válidos.");
  if (new TextEncoder().encode(JSON.stringify(project.files ?? {})).length > 2_100_000) throw new Refused("El proyecto pasa de 2 MB.");
  const main = project.files?.[project.main_file] !== undefined ? project.main_file : "index.html";
  if (!/\.html?$/i.test(main) || project.files?.[main] === undefined) throw new Refused("El archivo principal debe ser una página HTML.");
  const icon = body.icon ? iconBytes(body.icon) : null;

  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const iconPath = icon ? `${user}/icono-${crypto.randomUUID()}.png` : null;
  const job = { title, main, files: project.files, package: "app.icegloo.p" + project.id.replaceAll("-", ""), version_code: Math.floor(Date.now() / 60_000), icon: iconPath };
  const made = await db.rpc("apk_reserve", { p_user: user, p_project: project.id, p_title: title, p_token_hash: await sha256(token), p_job: job, p_platform: platform });
  if (made.error) {
    const credits = /ICE: (No te quedan créditos.*)/.exec(made.error.message);
    if (credits) throw new Refused(credits[1], 429);
    if (/apk_cupo/.test(made.error.message)) throw new Refused("No te queda cupo. Cada 3 días: 1 programa de Windows o 2 APK de Android.", 429);
    if (/apk_en_curso/.test(made.error.message)) throw new Refused("Ya hay una compilación en marcha. Espera a que termine.", 429);
    throw made.error;
  }
  const id = made.data as string;
  try {
    if (icon) must(await db.storage.from(BUCKET).upload(iconPath, icon, { contentType: "image/png" }));
    const response = await env.fetch(`https://api.github.com/repos/${env.repo}/actions/workflows/${PLATFORMS[platform].workflow}/dispatches`, {
      method: "POST", signal: AbortSignal.timeout(20_000),
      headers: { Authorization: "Bearer " + env.githubToken, Accept: "application/vnd.github+json", "User-Agent": "icegloo", "X-GitHub-Api-Version": "2022-11-28" },
      body: JSON.stringify({ ref: "main", inputs: { id, token } }),
    });
    if (!response.ok) throw new Error("GitHub respondió " + response.status);
  } catch (error) {
    console.error(error);
    await db.from("ice_apk_builds").update({ status: "error", job: null, token_hash: null }).eq("id", id);
    throw new Refused("No se pudo arrancar el compilador. No se gastaron créditos ni cupo.", 502);
  }
  return { id };
}
