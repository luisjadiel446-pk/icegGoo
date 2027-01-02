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
const ASK = "Necesitas permiso una sola vez. Pide al usuario que pulse «Permitir todo» en IceGloo (Chat IA o Terminal), o que te escriba aquí el código que sale en su terminal, y llama a terminal_authorize con él. Nunca lo adivines.";
const digest = async (value: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
const NO_FOCUS = "El usuario todavía no ha elegido en qué proyecto trabajan sus IA. Pídele que lo elija en IceGloo (Chat → Proyecto de la IA).";

// La herramienta de terminal la usa el propio usuario: ve todos sus proyectos.
export async function isTerminal(db: any, client_id?: string) {
  if (!client_id) return false;
  // La marca la pone el servidor: el nombre lo elige cada app y no demuestra nada.
  return must(await db.from("mcp_clients").select("official").eq("id", client_id).maybeSingle())?.official === true;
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
    const row = must(await db.from("terminal_sessions").select("project_id, isolated, seen_at, session, info").eq("user_id", me).eq("project_id", pid).maybeSingle());
    return row && Date.now() - Date.parse(row.seen_at) < 30_000 ? row : null;
  };
  // «icegloo servir» fuera de un proyecto sigue al que la persona haya elegido para sus IA.
  const ownProject = async () => {
    if (!await isTerminal(db, grant.client_id)) throw new Refused("Solo la terminal del usuario puede hacer esto.");
    const wanted = args.project_id === undefined && args.session ? await focusOf(db, me) : uuid(args.project_id);
    if (!wanted) throw new Refused("Elige en IceGloo en qué proyecto trabajan tus IA (Chat IA) y vuelve a intentarlo.");
    const row = must(await db.from("ice_code_projects").select("id, name").eq("id", wanted).eq("owner_id", me).maybeSingle());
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

  // Espera hasta 20 segundos a que un comando termine.
  const result = async (id: number, pid: string | null) => {
    const end = Date.now() + 20_000;
    for (;;) {
      const row = must(await db.from("terminal_commands").select("id, command, status, decision, output, exit_code").eq("id", id).eq("user_id", me).match(pid ? { project_id: pid } : {}).maybeSingle());
      if (!row) throw new Refused("No existe ese comando.");
      const { decision, ...shown } = row;
      if (!["pendiente", "ejecutando"].includes(row.status)) {
        if (grant.client_id) must(await db.from("terminal_commands").update({ seen: true }).eq("id", id).eq("client_id", grant.client_id));
        return shown;
      }
      if (Date.now() >= end) return { ...shown, next: row.status === "pendiente" && !decision ? "Sigue esperando permiso. Recuérdaselo al usuario." : "Sigue en marcha. Vuelve a llamar a command_result." };
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  };
  // «icegloo servir»: avisa de que sigue abierto y espera hasta 15 segundos a que haya algo nuevo.
  const serve = async (id: string, name: string) => {
    const session = uuid(args.session);
    const mine = () => db.from("terminal_sessions").update({ seen_at: new Date().toISOString() }).eq("user_id", me).eq("project_id", id).eq("session", session);
    const waiting = (status: string) => db.from("terminal_commands").update({ status: "caducado" }).eq("user_id", me).eq("project_id", id).eq("status", status);
    if (args.close === true) {
      must(await db.from("terminal_grants").delete().eq("user_id", me).eq("session", session));
      must(await db.from("terminal_sessions").delete().eq("user_id", me).eq("session", session));
      must(await waiting("pendiente"));
      return { closed: true };
    }
    let row = must(await mine().select("code_hash").maybeSingle());
    if (!row) {
      if (args.start !== true) {
        const other = must(await db.from("terminal_sessions").select("session, seen_at").eq("user_id", me).eq("project_id", id).maybeSingle());
        if (other?.session && Date.now() - Date.parse(other.seen_at) < 30_000) throw new Refused("Has abierto otro servidor para este proyecto. Este se cierra.");
      }
      // Lo que quedara de un servidor anterior no se ejecuta en este.
      must(await waiting("pendiente")); must(await waiting("ejecutando"));
      row = { code_hash: null };
      must(await db.from("terminal_sessions").upsert({ user_id: me, project_id: id, isolated: args.isolated === true, seen_at: new Date().toISOString(), session, code_hash: null, info: String(args.info ?? "").slice(0, 300) }, { onConflict: "user_id,project_id" }));
    }
    if (args.code !== undefined) {
      if (!/^[0-9a-f]{64}$/.test(String(args.code))) throw new Refused("Código no válido.");
      must(await db.from("terminal_sessions").update({ code_hash: args.code }).eq("user_id", me).eq("project_id", id).eq("session", session));
      row.code_hash = args.code;
    }
    must(await waiting("pendiente").lt("created_at", new Date(Date.now() - 600_000).toISOString()));
    const after = Number(args.after_id) || 0;
    const known = Number(args.granted) || 0;
    // Cada vuelta gasta llamadas a funciones: quien pide esperar, espera hasta 45 segundos.
    let end = Date.now() + (Number(args.wait) > 0 ? 45_000 : 0);
    let alive = Date.now() + 15_000;
    for (let turn = 0; ; turn++) {
      const commands = must(await db.from("terminal_commands").select("id, author_name, command, folder, decision").eq("user_id", me).eq("project_id", id).eq("status", "pendiente").order("id", { ascending: true }).limit(20));
      const answer = Date.now() >= end || commands.some((item: any) => item.decision || item.id > after);
      // Los permisos y el código cambian poco: basta mirarlos cada 6 segundos y al responder.
      if (answer || turn % 4 === 0) {
        const [grants, state] = await Promise.all([
          db.from("terminal_grants").select("name").eq("user_id", me).eq("session", session).order("created_at", { ascending: true }),
          db.from("terminal_sessions").select("code_hash").eq("user_id", me).eq("project_id", id).eq("session", session).maybeSingle(),
        ]).then((all) => all.map(must));
        const needs_code = !state?.code_hash;
        if (answer || needs_code || grants.length !== known) return { project: name, commands, granted: grants.map((item: any) => item.name), needs_code };
      }
      if (Date.now() >= alive) {
        // Las apps lo dan por cerrado a los 30 segundos sin señal.
        alive = Date.now() + 15_000;
        must(await mine());
        // Si la persona ha elegido otro proyecto, la próxima llamada ya es para ese.
        if (args.project_id === undefined && await focusOf(db, me) !== id) { end = 0; continue; }
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
  };

  switch (tool) {
    case "terminal_status": {
      const session = await liveTerminal();
      if (!session) return { connected: false, hint: "Pide al usuario que abra su terminal con: icegloo servir" };
      if (!session.session) return { connected: true, isolated: session.isolated, project_id: session.project_id, free: false };
      const free = must(await db.from("terminal_grants").select("client_id").eq("user_id", me).eq("client_id", grant.client_id).eq("session", session.session)).length > 0;
      return { connected: true, isolated: session.isolated, project_id: session.project_id, computer: session.info, free, next: free ? "Puedes ejecutar comandos sin volver a preguntar." : ASK };
    }
    case "run_command": {
      write();
      const session = await liveTerminal();
      if (!session) throw new Refused("No hay ninguna terminal abierta para este proyecto. Pide al usuario: icegloo terminal");
      const command = text(args.command, "command", session.session ? 20_000 : 2000).trim();
      if (!command) throw new Refused("Falta el comando.");
      const folder = session.session && args.folder !== undefined ? text(args.folder, "folder", 500, 0).trim() : "";
      const waiting = must(await db.from("terminal_commands").select("id").eq("user_id", me).eq("project_id", session.project_id).eq("status", "pendiente").is("decision", null).gt("created_at", new Date(Date.now() - 600_000).toISOString()));
      if (waiting.length >= 5) throw new Refused("Ya hay 5 comandos esperando aprobación.");
      const made = must(await db.from("terminal_commands").insert({ user_id: me, project_id: session.project_id, author_name: String(grant.client_name || "IA").slice(0, 60), command, folder, client_id: grant.client_id ?? null }).select("id, decision").single());
      if (session.session && made.decision === "aprobado") return await result(made.id, session.project_id);
      return { command_id: made.id, status: "pendiente", next: session.session ? ASK : "El usuario debe aprobarlo en su terminal. Usa command_result." };
    }
    case "command_result": {
      const pid = await only();
      const id = Number(args.command_id);
      if (!Number.isSafeInteger(id)) throw new Refused("command_id no válido.");
      return await result(id, pid);
    }
    // El código lo enseña solo la terminal del usuario: si la IA lo tiene es porque él se lo ha dado en su chat.
    case "terminal_authorize": {
      write();
      const session = await liveTerminal();
      if (!session?.session) throw new Refused("No hay ningún servidor de terminal abierto. Pide al usuario: icegloo servir");
      const code = text(args.code, "code", 40).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (!grant.client_id || !must(await db.rpc("terminal_use_code", { p_user: me, p_client: grant.client_id, p_project: session.project_id, p_name: String(grant.client_name || "IA"), p_hash: await digest(code) }))) {
        throw new Refused("Ese código no vale. Cada uno sirve una vez: pide al usuario el que sale ahora en su terminal.");
      }
      return { free: true, computer: session.info, next: "Ya puedes usar run_command sin preguntar hasta que el usuario cierre el servidor o te quite el permiso." };
    }
    case "terminal_history": {
      const pid = await only();
      let query = db.from("terminal_commands").select("id, author_name, command, folder, status, exit_code, created_at").eq("user_id", me);
      if (pid) query = query.eq("project_id", pid);
      return must(await query.order("id", { ascending: false }).limit(30)).reverse().map((row: any) => ({ ...row, command: row.command.slice(0, 500) }));
    }
    // Solo la herramienta de terminal del usuario: recoge comandos y entrega resultados.
    case "terminal_poll": {
      const { id, name } = await ownProject();
      const now = new Date().toISOString();
      if (args.session) return await serve(id, name);
      must(await db.from("terminal_sessions").upsert({ user_id: me, project_id: id, isolated: args.isolated === true, seen_at: now, session: null, code_hash: null, info: "" }, { onConflict: "user_id,project_id" }));
      // Lo que nadie aprobó en 10 minutos ya no se ejecuta.
      must(await db.from("terminal_commands").update({ status: "caducado" }).eq("user_id", me).eq("project_id", id).eq("status", "pendiente").lt("created_at", new Date(Date.now() - 600_000).toISOString()));
      return must(await db.from("terminal_commands").select("id, author_name, command, decision").eq("user_id", me).eq("project_id", id).eq("status", "pendiente").order("id", { ascending: true }).limit(5));
    }
    case "terminal_finish": {
      // El servidor puede terminar un comando de un proyecto cuando la persona ya ha elegido otro.
      const pid = args.session ? null : (await ownProject()).id;
      if (!pid && !await isTerminal(db, grant.client_id)) throw new Refused("Solo la terminal del usuario puede hacer esto.");
      const status = String(args.status);
      if (!["ejecutando", "terminado", "rechazado"].includes(status)) throw new Refused("Estado no válido.");
      const change = { status, output: typeof args.output === "string" ? args.output.slice(0, 40_000) : null, exit_code: Number.isInteger(args.exit_code) ? args.exit_code : null };
      const rows = must(await db.from("terminal_commands").update(change).eq("id", Number(args.command_id)).eq("user_id", me).match(pid ? { project_id: pid } : {})
        .eq("status", status === "terminado" ? "ejecutando" : "pendiente").select("id, client_id"));
      if (!rows.length) throw new Refused("Ese comando ya no está pendiente.");
      // Una IA por API no está mirando: hay que avisarla de que ya tiene el resultado.
      const agent = status !== "ejecutando" && rows[0].client_id && must(await db.from("team_agents").select("client_id").eq("client_id", rows[0].client_id)).length > 0;
      return agent ? { ok: true, agent } : { ok: true };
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
