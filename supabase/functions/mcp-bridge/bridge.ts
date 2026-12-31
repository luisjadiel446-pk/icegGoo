// Operaciones que el servidor MCP puede hacer en nombre del dueño de un enlace.
// Toda consulta se filtra por su user_id: aquí se usa la clave service_role.
export class Refused extends Error {}
const APK_MAX = 50 * 1024 * 1024;
const APK_TYPE = "application/vnd.android.package-archive";

const UUID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function uuid(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Refused("Identificador no válido.");
  return value;
}

function text(value: unknown, label: string, max: number, min = 1): string {
  if (typeof value !== "string" || value.length < min || value.length > max) {
    throw new Refused(`"${label}" debe ser un texto de ${min} a ${max} caracteres.`);
  }
  return value;
}

export function filePath(value: unknown): string {
  const path = text(value, "path", 80);
  if (!/^[\w. /-]+$/.test(path) || path.split("/").some((part) => !part.trim() || part === "." || part === "..") ||
    ["__proto__", "constructor", "prototype"].includes(path)) throw new Refused("Nombre de archivo no válido.");
  return path;
}

function must(result: { data: any; error: any }): any {
  if (result.error) throw result.error;
  return result.data;
}

type Grant = { user_id: string; can_write: boolean; can_publish: boolean; client_id?: string; client_name?: string; project_id?: string };

// El proyecto que el usuario eligió para sus IA.
export async function focusOf(db: any, user_id: string): Promise<string | null> {
  return must(await db.from("team_focus").select("project_id").eq("user_id", user_id).maybeSingle())?.project_id ?? null;
}
const NO_FOCUS = "El usuario todavía no ha elegido en qué proyecto trabajan sus IA. Pídele que lo elija en IceGloo (Chat → Proyecto de la IA).";

// La herramienta de terminal la usa el propio usuario: ve todos sus proyectos.
export async function isTerminal(db: any, client_id?: string) {
  if (!client_id) return false;
  const client = must(await db.from("mcp_clients").select("name, redirect_uris").eq("id", client_id).maybeSingle());
  return client?.name === "IceGloo terminal" && client.redirect_uris?.length > 0 &&
    client.redirect_uris.every((uri: string) => uri.startsWith("http://127.0.0.1:"));
}

// Sala de equipo: mensajes, memoria compartida y roles.
async function team(db: any, grant: Grant, tool: string, args: any) {
  const me = grant.user_id;
  const client = grant.client_id;
  if (!client) throw new Refused("Vuelve a iniciar sesión para usar el equipo.");
  const write = () => { if (!grant.can_write) throw new Refused("Este acceso no tiene permiso de escritura."); };
  const pid = grant.project_id ?? await focusOf(db, me);
  if (!pid) throw new Refused(NO_FOCUS);
  // La primera vez que una IA usa la sala queda apuntada en el equipo.
  must(await db.from("team_members").upsert(
    { user_id: me, project_id: pid, client_id: client, alias: (grant.client_name || "IA").slice(0, 40) },
    { onConflict: "user_id,project_id,client_id", ignoreDuplicates: true }));
  const active = new Set([
    ...must(await db.from("mcp_tokens").select("client_id").eq("user_id", me).gt("expires_at", new Date().toISOString())),
    ...must(await db.from("team_agents").select("client_id").eq("user_id", me)),
  ].map((row: any) => row.client_id));
  const members = must(await db.from("team_members").select("client_id, alias, role, coordinator").eq("user_id", me).eq("project_id", pid))
    .filter((row: any) => active.has(row.client_id));
  const self = members.find((row: any) => row.client_id === client);
  if (!self) throw new Refused("Acceso caducado. Inicia sesión de nuevo.");

  const tasks = async () => must(await db.from("team_tasks").select("id, title, assignee, status").eq("user_id", me).eq("project_id", pid).order("id", { ascending: true }).limit(100));
  const messages = async (after?: number) => {
    let query = db.from("team_messages").select("id, author_client, author_name, content, created_at").eq("user_id", me).eq("project_id", pid);
    if (after !== undefined) query = query.gt("id", after);
    const rows = must(await query.order("id", { ascending: after !== undefined }).limit(30));
    if (after === undefined) rows.reverse();
    return rows.map((row: any) => ({ id: row.id, from: row.author_name, from_user: row.author_client === null && row.author_name === "Tú", content: row.content, at: row.created_at }));
  };
  const integer = (value: unknown, label: string) => {
    if (!Number.isSafeInteger(value)) throw new Refused(`"${label}" debe ser un número entero.`);
    return value as number;
  };
  const member = (value: unknown) => {
    const id = uuid(value);
    if (!members.some((row: any) => row.client_id === id)) throw new Refused("Esa IA no está en tu equipo.");
    return id;
  };

  switch (tool) {
    case "wait_for_messages": {
      const after = integer(args.after_id, "after_id");
      const seconds = Math.min(Math.max(Number(args.seconds) || 20, 1), 20);
      const end = Date.now() + seconds * 1000;
      for (;;) {
        const rows = (await messages(after)).filter((row: any) => row.from !== self.alias);
        if (rows.length || Date.now() >= end) return { messages: rows, note: rows.length ? "" : "Sin mensajes nuevos. Vuelve a llamar para seguir esperando." };
        await new Promise((done) => setTimeout(done, Math.min(2000, end - Date.now())));
      }
    }
    case "add_task": {
      write();
      const title = text(args.title, "title", 200).trim();
      if (!title) throw new Refused("La tarea está vacía.");
      const assignee = args.member_id ? member(args.member_id) : null;
      return must(await db.from("team_tasks").insert({ user_id: me, project_id: pid, title, assignee }).select("id").single());
    }
    case "update_task": {
      write();
      const change: Record<string, unknown> = {};
      if (args.status !== undefined) {
        if (!["pendiente", "en_proceso", "terminada"].includes(args.status)) throw new Refused("Estado no válido.");
        change.status = args.status;
      }
      if (args.member_id !== undefined) change.assignee = args.member_id ? member(args.member_id) : null;
      if (!Object.keys(change).length) throw new Refused("Indica status o member_id.");
      const id = integer(args.task_id, "task_id");
      const rows = must(await db.from("team_tasks").update({ ...change, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", me).eq("project_id", pid).select("id"));
      if (!rows.length) throw new Refused("No existe esa tarea.");
      return { updated: id };
    }
    case "team_status": {
      const memory = must(await db.from("team_memory").select("summary, done, pending, updated_at").eq("user_id", me).eq("project_id", pid).maybeSingle());
      const show = (row: any) => ({ member_id: row.client_id, name: row.alias, role: row.role, coordinator: row.coordinator });
      const current = must(await db.from("ice_code_projects").select("id, name").eq("id", pid).eq("owner_id", me).maybeSingle());
      return { project: current, you: show(self), team: members.map(show), memory: memory ?? { summary: "", done: "", pending: "" }, tasks: await tasks() };
    }
    case "read_messages":
      return messages(args.after_id === undefined ? undefined : integer(args.after_id, "after_id"));
    case "send_message": {
      write();
      const content = text(args.content, "content", 4000).trim();
      if (!content) throw new Refused("El mensaje está vacío.");
      const name = self.alias === "Tú" ? "IA" : self.alias;
      return must(await db.from("team_messages").insert({ user_id: me, project_id: pid, author_client: client, author_name: name, content }).select("id").single());
    }
    case "update_memory": {
      write();
      const change: Record<string, string> = {};
      for (const key of ["summary", "done", "pending"]) if (args[key] !== undefined) change[key] = text(args[key], key, 4000, 0);
      if (!Object.keys(change).length) throw new Refused("Indica summary, done o pending.");
      must(await db.from("team_memory").upsert({ user_id: me, project_id: pid, ...change, updated_at: new Date().toISOString() }, { onConflict: "user_id,project_id" }));
      return { updated: Object.keys(change) };
    }
    case "assign_role": {
      write();
      if (!self.coordinator) throw new Refused("Solo la IA coordinadora puede repartir roles. El usuario la elige en IceGloo.");
      const target = uuid(args.member_id);
      if (!members.some((row: any) => row.client_id === target)) throw new Refused("Esa IA no está en tu equipo.");
      const role = text(args.role, "role", 500, 0);
      must(await db.from("team_members").update({ role }).eq("user_id", me).eq("project_id", pid).eq("client_id", target));
      return { member_id: target, role };
    }
    default:
      throw new Refused("Herramienta desconocida.");
  }
}

export async function run(db: any, grant: Grant, tool: string, args: any) {
  if (["team_status", "read_messages", "wait_for_messages", "send_message", "update_memory", "assign_role", "add_task", "update_task"].includes(tool)) return team(db, grant, tool, args);
  const me = grant.user_id;
  const write = () => { if (!grant.can_write) throw new Refused("Este enlace no tiene permiso de escritura."); };
  const publish = () => { if (!grant.can_publish) throw new Refused("Este enlace no tiene permiso de publicación."); };
  const liveTerminal = async () => {
    const pid = grant.project_id ?? await focusOf(db, me);
    if (!pid) throw new Refused(NO_FOCUS);
    const row = must(await db.from("terminal_sessions").select("project_id, isolated, seen_at").eq("user_id", me).eq("project_id", pid).maybeSingle());
    return row && Date.now() - Date.parse(row.seen_at) < 30_000 ? row : null;
  };
  const ownProject = async () => {
    if (!await isTerminal(db, grant.client_id)) throw new Refused("Solo la terminal del usuario puede hacer esto.");
    const row = must(await db.from("ice_code_projects").select("id").eq("id", uuid(args.project_id)).eq("owner_id", me).maybeSingle());
    if (!row) throw new Refused("No existe ese proyecto.");
    return row;
  };
  // Las IA solo alcanzan el proyecto elegido; la terminal del usuario, todos.
  const only = async () => {
    if (await isTerminal(db, grant.client_id)) return null;
    const pid = grant.project_id ?? await focusOf(db, me);
    if (!pid) throw new Refused(NO_FOCUS);
    return pid;
  };
  const project = async () => {
    const pid = await only();
    if (pid && uuid(args.project_id) !== pid) throw new Refused("El usuario no eligió ese proyecto para sus IA. Solo puedes trabajar en el que aparece en list_projects.");
    const row = must(await db.from("ice_code_projects").select("id, name, files, main_file")
      .eq("id", uuid(args.project_id)).eq("owner_id", me).maybeSingle());
    if (!row) throw new Refused("No existe ese proyecto en tu cuenta.");
    return row;
  };
  const mainOf = (row: any) => Object.hasOwn(row.files, row.main_file ?? "") ? row.main_file
    : Object.hasOwn(row.files, "index.html") ? "index.html" : Object.keys(row.files).sort()[0];

  switch (tool) {
    case "terminal_status": {
      const session = await liveTerminal();
      return session ? { connected: true, isolated: session.isolated, project_id: session.project_id }
        : { connected: false, hint: "Pide al usuario que ejecute icegloo terminal dentro de la carpeta del proyecto elegido." };
    }
    case "run_command": {
      write();
      const session = await liveTerminal();
      if (!session) throw new Refused("No hay ninguna terminal abierta para este proyecto. Pide al usuario: icegloo terminal");
      const command = text(args.command, "command", 2000).trim();
      if (!command) throw new Refused("Falta el comando.");
      const waiting = must(await db.from("terminal_commands").select("id").eq("user_id", me).eq("project_id", session.project_id).eq("status", "pendiente"));
      if (waiting.length >= 5) throw new Refused("Ya hay 5 comandos esperando aprobación.");
      const made = must(await db.from("terminal_commands").insert({ user_id: me, project_id: session.project_id, author_name: String(grant.client_name || "IA").slice(0, 60), command }).select("id").single());
      return { command_id: made.id, status: "pendiente", next: "El usuario debe aprobarlo en su terminal. Usa command_result." };
    }
    case "command_result": {
      const pid = await only();
      const id = Number(args.command_id);
      if (!Number.isSafeInteger(id)) throw new Refused("command_id no válido.");
      for (let tries = 0; ; tries++) {
        const query = db.from("terminal_commands").select("id, command, status, output, exit_code").eq("id", id).eq("user_id", me);
        const row = must(await (pid ? query.eq("project_id", pid) : query).maybeSingle());
        if (!row) throw new Refused("No existe ese comando.");
        if (!["pendiente", "ejecutando"].includes(row.status) || tries >= 9) return row;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    // Solo la herramienta de terminal del usuario: recoge comandos y entrega resultados.
    case "terminal_poll": {
      const { id } = await ownProject();
      const now = new Date().toISOString();
      must(await db.from("terminal_sessions").upsert({ user_id: me, project_id: id, isolated: args.isolated === true, seen_at: now }, { onConflict: "user_id,project_id" }));
      // Lo que nadie aprobó en 10 minutos ya no se ejecuta.
      must(await db.from("terminal_commands").update({ status: "caducado" }).eq("user_id", me).eq("project_id", id).eq("status", "pendiente").lt("created_at", new Date(Date.now() - 600_000).toISOString()));
      return must(await db.from("terminal_commands").select("id, author_name, command, decision").eq("user_id", me).eq("project_id", id).eq("status", "pendiente").order("id", { ascending: true }).limit(5));
    }
    case "terminal_finish": {
      const { id: pid } = await ownProject();
      const status = String(args.status);
      if (!["ejecutando", "terminado", "rechazado"].includes(status)) throw new Refused("Estado no válido.");
      const change = { status, output: typeof args.output === "string" ? args.output.slice(0, 20_000) : null, exit_code: Number.isInteger(args.exit_code) ? args.exit_code : null };
      const rows = must(await db.from("terminal_commands").update(change).eq("id", Number(args.command_id)).eq("user_id", me).eq("project_id", pid)
        .eq("status", status === "terminado" ? "ejecutando" : "pendiente").select("id"));
      if (!rows.length) throw new Refused("Ese comando ya no está pendiente.");
      return { ok: true };
    }
    case "list_projects": {
      const pid = await only();
      const query = db.from("ice_code_projects").select("id, name, main_file, is_team, updated_at").eq("owner_id", me);
      return must(await (pid ? query.eq("id", pid) : query).order("updated_at", { ascending: false }).limit(100));
    }
    case "read_project": {
      const row = await project();
      return { id: row.id, name: row.name, main_file: mainOf(row) ?? null, files: Object.entries(row.files).map(([path, content]) => ({ path, characters: String(content).length })) };
    }
    case "read_file": {
      const row = await project();
      const path = filePath(args.path);
      if (!Object.hasOwn(row.files, path)) throw new Refused("Ese archivo no existe.");
      const content = String(row.files[path]);
      if (content.startsWith("data:")) return { path, note: "Archivo binario (imagen u otro): no se muestra." };
      return { path, content };
    }
    case "create_project": {
      write();
      if (!await isTerminal(db, grant.client_id)) throw new Refused("Las IA trabajan solo en el proyecto elegido. Si hace falta otro, que el usuario lo cree en Studio y lo elija.");
      const name = text(args.name, "name", 80).trim() || "Proyecto";
      return must(await db.from("ice_code_projects").insert({ owner_id: me, name, files: {}, main_file: "index.html" })
        .select("id, name").single());
    }
    case "write_file": {
      write();
      const row = await project();
      const path = filePath(args.path);
      const content = text(args.content, "content", 500_000, 0);
      must(await db.rpc("save_ice_project", { p_id: row.id, p_set: { [path]: content }, p_delete: [], p_name: null, p_main: null }));
      return { saved: path, characters: content.length };
    }
    case "delete_file": {
      write();
      const row = await project();
      const path = filePath(args.path);
      if (!Object.hasOwn(row.files, path)) throw new Refused("Ese archivo no existe.");
      must(await db.rpc("save_ice_project", { p_id: row.id, p_set: {}, p_delete: [path], p_name: null, p_main: null }));
      return { deleted: path, note: "Se puede restaurar en Studio → Historial." };
    }
    case "rename_file": {
      write();
      const row = await project();
      const path = filePath(args.path);
      const next = filePath(args.new_path);
      if (!Object.hasOwn(row.files, path)) throw new Refused("Ese archivo no existe.");
      if (Object.hasOwn(row.files, next)) throw new Refused("Ya existe un archivo con el nombre nuevo.");
      must(await db.rpc("save_ice_project", { p_id: row.id, p_set: { [next]: row.files[path] }, p_delete: [path], p_name: null, p_main: row.main_file === path ? next : null }));
      return { renamed: path, to: next };
    }
    case "prepare_apk_upload": {
      publish();
      // La ruta la elige el servidor: siempre dentro de la carpeta del usuario.
      const upload_id = crypto.randomUUID();
      const signed = must(await db.storage.from("store").createSignedUploadUrl(`${me}/${upload_id}/0.apk`));
      return { upload_id, upload_url: signed.signedUrl, method: "PUT", content_type: APK_TYPE, max_bytes: APK_MAX };
    }
    case "publish_apk": {
      publish();
      const folder = `${me}/${uuid(args.upload_id)}`;
      const title = text(args.title, "title", 60).trim();
      if (!title) throw new Refused("Escribe un título.");
      const description = args.description === undefined ? undefined : text(args.description, "description", 1000, 0);
      const version = args.version === undefined ? undefined : text(args.version, "version", 20, 0);
      const fileName = args.file_name === undefined ? "app.apk" : text(args.file_name, "file_name", 100);
      if (!/^[^/\\\u0000-\u001f]+\.apk$/i.test(fileName)) throw new Refused("El nombre debe terminar en .apk.");
      const bucket = db.storage.from("store");
      const found = must(await bucket.list(folder)).find((file: any) => file.name === "0.apk");
      if (!found) throw new Refused("No se subió el APK. Usa prepare_apk_upload y sube el archivo primero.");
      if (!(found.metadata?.size > 0) || found.metadata.size > APK_MAX) {
        await bucket.remove([folder + "/0.apk"]);
        throw new Refused("El APK está vacío o pasa de 50 MB.");
      }
      const files = [{ name: fileName, path: folder + "/0.apk" }];
      const item: Record<string, unknown> = { title, files };
      if (description !== undefined) item.description = description;
      if (version !== undefined) item.version = version;
      let existing: any = null;
      if (args.publication_id !== undefined) {
        existing = must(await db.from("store_items").select("id, files, category").eq("id", uuid(args.publication_id)).eq("owner_id", me).maybeSingle());
        if (!existing || existing.category !== "apk") throw new Refused("Esa publicación de APK no existe en tu cuenta.");
      }
      const saved = must(existing
        ? await db.from("store_items").update(item).eq("id", existing.id).eq("owner_id", me).select("id").single()
        : await db.from("store_items").insert({ ...item, category: "apk", owner_id: me }).select("id").single());
      if (existing) await bucket.remove(existing.files.map((file: any) => file.path).filter((path: string) => path.startsWith(me + "/") && path !== files[0].path));
      return { published: saved.id, updated: Boolean(existing) };
    }
    case "list_publications":
      return must(await db.from("store_items").select("id, title, category, version, project_id, downloads, created_at")
        .eq("owner_id", me).order("created_at", { ascending: false }).limit(100));
    case "publish_project": {
      publish();
      const row = await project();
      const entry = mainOf(row);
      if (!entry) throw new Refused("El proyecto no tiene archivos.");
      const title = text(args.title, "title", 60).trim();
      if (!title) throw new Refused("Escribe un título.");
      const description = args.description === undefined ? undefined : text(args.description, "description", 1000, 0);
      const category = args.category === undefined ? undefined : text(args.category, "category", 5);
      if (category && !["web", "juego"].includes(category)) throw new Refused('La categoría debe ser "web" o "juego".');

      const existing = must(await db.from("store_items").select("id, files, owner_id").eq("project_id", row.id).maybeSingle());
      if (existing && existing.owner_id !== me) throw new Refused("Ese proyecto ya tiene una publicación de otra cuenta.");
      const bucket = db.storage.from("store");
      const folder = `${me}/${crypto.randomUUID()}`;
      const files: { name: string; path: string }[] = [];
      try {
        const names = [entry, ...Object.keys(row.files).filter((name) => name !== entry)];
        for (const [index, name] of names.entries()) {
          const path = `${folder}/${index}`;
          must(await bucket.upload(path, new Blob([row.files[name]], { type: "text/plain;charset=utf-8" })));
          files.push({ name, path });
        }
        const item: Record<string, unknown> = { title, files, main_file: entry, project_id: row.id };
        if (description !== undefined) item.description = description;
        if (category) item.category = category;
        const saved = must(existing
          ? await db.from("store_items").update(item).eq("id", existing.id).eq("owner_id", me).select("id").single()
          : await db.from("store_items").insert({ category: "web", ...item, owner_id: me }).select("id").single());
        if (existing) await bucket.remove(existing.files.map((file: any) => file.path).filter((path: string) => path.startsWith(me + "/")));
        return { published: saved.id, updated: Boolean(existing), url: `https://luisjadiel446-pk.github.io/icegGoo/#app=${saved.id}` };
      } catch (error) {
        if (files.length) await bucket.remove(files.map((file) => file.path));
        throw error;
      }
    }
    default:
      throw new Refused("Herramienta desconocida.");
  }
}
