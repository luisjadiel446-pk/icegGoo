// Acciones de administración. Solo las cuentas de ice_admins, con un inicio de sesión reciente.
export class Refused extends Error {
  status: number;
  constructor(message: string, status = 422) { super(message); this.status = status; }
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SITE = "https://luisjadiel446-pk.github.io/icegGoo/";
const MAX_AGE = 12 * 60 * 60; // segundos

function must<T>({ data, error }: { data: T; error: unknown }): T {
  if (error) throw error;
  return data;
}

// El token ya fue validado por getUser; aquí solo se lee cuándo se escribió la clave.
function passwordAge(jwt: string, now: number) {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1].replaceAll("-", "+").replaceAll("_", "/")));
    const login = (payload.amr ?? []).find((item: any) => item.method === "password");
    return login ? now - login.timestamp : Infinity;
  } catch { return Infinity; }
}

async function authorize(db: any, jwt: string, now: number) {
  const { data, error } = jwt ? await db.auth.getUser(jwt) : { data: null, error: true };
  const id = data?.user?.id;
  if (error || !id) throw new Refused("Inicia sesión.", 401);
  const admin = must<any>(await db.from("ice_admins").select("slot").eq("user_id", id).maybeSingle());
  if (!admin) throw new Refused("No permitido.", 403);
  if (passwordAge(jwt, now) > MAX_AGE) throw new Refused("Por seguridad, cierra sesión y vuelve a entrar con tu clave.", 401);
  return { id, slot: admin.slot as number };
}

async function allUsers(db: any) {
  const users: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const batch = must<any>(await db.auth.admin.listUsers({ page, perPage: 1000 })).users;
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

// Cuenta sobre la que se actúa: nunca otra cuenta de administración.
async function target(db: any, userId: unknown) {
  const id = String(userId ?? "");
  if (!UUID.test(id)) throw new Refused("Cuenta no válida.");
  if (must<any>(await db.from("ice_admins").select("slot").eq("user_id", id).maybeSingle())) throw new Refused("Las cuentas de administración están protegidas.", 403);
  const { data, error } = await db.auth.admin.getUserById(id);
  if (error || !data?.user) throw new Refused("No existe esa cuenta.", 404);
  return data.user;
}

async function item(db: any, itemId: unknown) {
  const id = String(itemId ?? "");
  if (!UUID.test(id)) throw new Refused("Publicación no válida.");
  const found = must<any>(await db.from("store_items").select("id, title, category, owner_id, files, images, review").eq("id", id).maybeSingle());
  if (!found) throw new Refused("No existe esa publicación.", 404);
  return found;
}

export async function run(db: any, jwt: string, body: any, now = Math.floor(Date.now() / 1000)) {
  const admin = await authorize(db, jwt, now);
  const log = async (action: string, detail: string) =>
    must(await db.from("ice_admin_log").insert({ admin_id: admin.id, slot: admin.slot, action, target: detail.slice(0, 300) }));
  const query = String(body.query ?? "").trim().toLowerCase().slice(0, 100);

  switch (body.action) {
    case "reviews":
    case "store": {
      let found = db.from("store_items").select("id, title, description, category, version, files, owner_id, hidden, review, created_at");
      if (body.action === "reviews") found = found.eq("review", "pendiente");
      const rows = must<any[]>(await found.order("created_at", { ascending: body.action === "reviews" }).limit(500));
      const names = new Map(must<any[]>(await db.from("ice_profiles").select("user_id, username")).map((row) => [row.user_id, row.username]));
      return rows.map((row) => ({ ...row, owner: names.get(row.owner_id) ?? "" })).filter((row) => (row.title + " " + row.owner).toLowerCase().includes(query)).slice(0, 100);
    }
    // Se aprueban los archivos que se revisaron: si cambiaron mientras tanto, hay que mirarlos otra vez.
    case "review": {
      const found = await item(db, body.id);
      const ok = body.ok === true;
      const note = String(body.note ?? "").trim().slice(0, 300);
      if (found.review !== "pendiente" || found.files?.[0]?.path !== body.path) throw new Refused("Esa publicación cambió. Actualiza la lista.", 409);
      if (!ok && !note) throw new Refused("Escribe el motivo para que su autor pueda corregirlo.");
      await log(ok ? "aprobar APK" : "rechazar APK", `${found.title} (${found.id})${ok ? "" : ": " + note}`);
      const done = must<any[]>(await db.from("store_items").update({ review: ok ? "aprobado" : "rechazado", review_note: ok ? "" : note })
        .eq("id", found.id).eq("review", "pendiente").eq("files", JSON.stringify(found.files)).select("id"));
      if (!done.length) throw new Refused("Esa publicación cambió. Actualiza la lista.", 409);
      return { ok: true };
    }
    case "hide": {
      const found = await item(db, body.id);
      const hidden = body.hidden === true;
      await log(hidden ? "retirar publicación" : "restaurar publicación", `${found.title} (${found.id})`);
      must(await db.from("store_items").update({ hidden }).eq("id", found.id));
      return { ok: true };
    }
    case "delete_item": {
      const found = await item(db, body.id);
      await log("borrar publicación", `${found.title} (${found.id})`);
      must(await db.from("store_items").delete().eq("id", found.id));
      // Las rutas las escribió el dueño: nunca se borra nada fuera de su carpeta.
      const paths = [...(found.files ?? []).map((file: any) => file.path), ...(found.images ?? [])]
        .filter((path) => typeof path === "string" && path.startsWith(found.owner_id + "/"));
      if (paths.length) await db.storage.from("store").remove(paths);
      return { ok: true };
    }
    case "users": {
      const names = new Map(must<any[]>(await db.from("ice_profiles").select("user_id, username")).map((row) => [row.user_id, row.username]));
      const admins = new Set(must<any[]>(await db.from("ice_admins").select("user_id")).map((row) => row.user_id));
      await log("buscar cuentas", query);
      return (await allUsers(db)).filter((user) => !admins.has(user.id))
        .map((user) => ({ id: user.id, email: user.email ?? "", username: names.get(user.id) ?? "", created_at: user.created_at, last_sign_in_at: user.last_sign_in_at ?? null, suspended: Boolean(user.banned_until && Date.parse(user.banned_until) > now * 1000) }))
        .filter((user) => (user.email + " " + user.username).toLowerCase().includes(query)).slice(0, 50);
    }
    case "recover": {
      const user = await target(db, body.user_id);
      await log("enviar recuperación", user.email);
      const { error } = await db.auth.resetPasswordForEmail(user.email, { redirectTo: SITE });
      if (error) throw new Refused("No se pudo enviar el correo. Espera un momento.");
      return { ok: true };
    }
    case "change_email": {
      const user = await target(db, body.user_id);
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!EMAIL.test(email) || email.length > 254 || email.endsWith(".invalid")) throw new Refused("Correo no válido.");
      await log("cambiar correo", `${user.email} → ${email}`);
      const { error } = await db.auth.admin.updateUserById(user.id, { email, email_confirm: true });
      if (error) throw new Refused("No se pudo cambiar (¿ese correo ya tiene cuenta?).");
      const sent = await db.auth.resetPasswordForEmail(email, { redirectTo: SITE });
      return { ok: true, sent: !sent.error };
    }
    case "suspend": {
      const user = await target(db, body.user_id);
      const suspended = body.suspended === true;
      await log(suspended ? "suspender cuenta" : "reactivar cuenta", user.email);
      const { error } = await db.auth.admin.updateUserById(user.id, { ban_duration: suspended ? "876000h" : "none" });
      if (error) throw error;
      // Sus IA conectadas pierden el acceso al momento.
      if (suspended) must(await db.from("mcp_tokens").delete().eq("user_id", user.id));
      return { ok: true };
    }
    case "reset_profile": {
      const user = await target(db, body.user_id);
      await log("restablecer perfil", user.email);
      must(await db.from("ice_profiles").update({ username: "user_" + user.id.replaceAll("-", "").slice(0, 12), avatar: null }).eq("user_id", user.id));
      return { ok: true };
    }
    case "stats": {
      const [users, items] = [await allUsers(db), must<any[]>(await db.from("store_items").select("hidden, review").limit(5000))];
      return {
        users: users.length, suspended: users.filter((user) => user.banned_until && Date.parse(user.banned_until) / 1000 > now).length,
        items: items.length, hidden: items.filter((row) => row.hidden).length, pending: items.filter((row) => row.review === "pendiente").length,
      };
    }
    case "log":
      return must(await db.from("ice_admin_log").select("slot, action, target, created_at").order("id", { ascending: false }).limit(100));
    case "export":
      await log("exportar registro", "");
      return must(await db.from("ice_admin_log").select("slot, action, target, created_at").order("id", { ascending: false }).limit(5000));
    default:
      throw new Refused("Acción desconocida.", 400);
  }
}
