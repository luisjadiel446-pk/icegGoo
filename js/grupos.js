/* Grupos: miembros por nombre de usuario, proyectos compartidos y chat. */
(() => {
  "use strict";
  const { byId, node, button } = window.IceUI;

  let current = null; // grupo abierto
  let channel = null;
  let generation = 0;
  const client = () => window.iceClient;
  const me = () => window.IceCode.user.id;
  const say = (text, error = false) => {
    byId("groupStatus").textContent = text;
    byId("groupStatus").classList.toggle("error", error);
  };

  // En pantallas anchas la lista y el grupo abierto se ven a la vez.
  const wide = window.matchMedia("(min-width: 1000px)");

  // Ejecuta una consulta y avisa si falla.
  async function attempt(query, message) {
    const { data, error } = await query;
    if (error) { say(message, true); return null; }
    return data ?? [];
  }

  // Muestra la lista y, si se pide (o hay sitio), abre un grupo.
  async function home(wanted) {
    const run = ++generation;
    current = null;
    byId("groupHome").hidden = false;
    byId("groupDetail").hidden = true;
    const groups = await attempt(client().from("ice_groups").select("id, name, description, owner_id").order("created_at"), "No se pudieron cargar tus grupos.");
    const mine = await attempt(client().from("ice_group_members").select("group_id, status").eq("user_id", me()), "No se pudieron cargar tus grupos.");
    if (run !== generation || !groups || !mine) return;
    const status = new Map(mine.map((row) => [row.group_id, row.status]));
    byId("groupList").replaceChildren(...(groups.length ? groups.map((group) => {
      const card = node("article", "store-card");
      card.dataset.group = group.id;
      const invited = status.get(group.id) === "invited";
      card.append(node("h3", "", group.name), node("p", "", group.description));
      const row = node("div", "row");
      if (invited) {
        card.prepend(node("span", "tag", "Invitación"));
        row.append(button("Aceptar", "btn btn--main", async () => {
          if (await attempt(client().from("ice_group_members").update({ status: "active" }).eq("group_id", group.id).eq("user_id", me()), "No se pudo aceptar.")) home(group.id);
        }), button("Rechazar", "btn btn--danger", async () => {
          await attempt(client().from("ice_group_members").delete().eq("group_id", group.id).eq("user_id", me()), "No se pudo rechazar.");
          home();
        }));
      } else row.append(button("Entrar", "btn btn--main", () => open(group)));
      card.append(row);
      return card;
    }) : [node("p", "muted", "Todavía no estás en ningún grupo.")]));
    const joined = groups.filter((group) => status.get(group.id) === "active");
    const pick = joined.find((group) => group.id === wanted) ?? (wide.matches ? joined[0] : null);
    if (pick) open(pick);
  }

  function open(group) {
    current = group;
    say("");
    byId("groupHome").hidden = !wide.matches;
    for (const card of byId("groupList").children) card.classList.toggle("is-open", card.dataset.group === group.id);
    byId("groupDetail").hidden = false;
    byId("groupTitle").textContent = group.name;
    byId("groupAbout").textContent = group.description;
    for (const id of ["groupProjects", "groupMembers", "groupMessages"]) byId(id).replaceChildren();
    byId("groupInvite").hidden = group.owner_id !== me();
    byId("groupLeave").textContent = group.owner_id === me() ? "Eliminar grupo" : "Salir del grupo";
    listen(true);
    detail();
    messages();
  }

  async function detail() {
    const group = current;
    const run = generation;
    const owner = group.owner_id === me();
    const members = await attempt(client().from("ice_group_members").select("user_id, role, status").eq("group_id", group.id), "No se pudo cargar el grupo.");
    const links = await attempt(client().from("ice_group_projects").select("project_id").eq("group_id", group.id), "No se pudo cargar el grupo.");
    const projects = await attempt(client().from("ice_code_projects").select("id, name, owner_id, is_team"), "No se pudo cargar el grupo.");
    if (!members || !links || !projects || run !== generation || current !== group) return;
    const people = await attempt(client().from("ice_profiles").select("user_id, username, avatar").in("user_id", members.map((row) => row.user_id)), "No se pudo cargar el grupo.");
    if (!people || run !== generation || current !== group) return;
    const person = new Map(people.map((row) => [row.user_id, row]));
    byId("groupMembers").replaceChildren(...members.map((member) => {
      const item = node("li");
      const face = node("span", "avatar");
      window.IceSections.paint(face, person.get(member.user_id));
      const note = member.role === "owner" ? " · dueño" : member.status === "invited" ? " · invitado" : "";
      item.append(face, node("span", "", (person.get(member.user_id)?.username ?? "usuario") + note));
      if (owner && member.role !== "owner") item.append(button("Quitar", "btn btn--danger", async () => {
        await attempt(client().from("ice_group_members").delete().eq("group_id", group.id).eq("user_id", member.user_id), "No se pudo quitar.");
        detail();
      }));
      return item;
    }));
    const shared = new Set(links.map((row) => row.project_id));
    const list = projects.filter((project) => shared.has(project.id));
    byId("groupProjects").replaceChildren(...(list.length ? list.map((project) => {
      const item = node("li");
      item.append(node("span", "", project.name), button("Abrir", "btn", () => window.IceCode.openById(project.id)));
      if (owner || project.owner_id === me()) item.append(button("Quitar", "btn btn--danger", async () => {
        await attempt(client().from("ice_group_projects").delete().eq("group_id", group.id).eq("project_id", project.id), "No se pudo quitar.");
        detail();
      }));
      return item;
    }) : [node("li", "muted", "Aún no hay proyectos.")]));
    const free = projects.filter((project) => project.owner_id === me() && !shared.has(project.id));
    byId("groupProjectPick").replaceChildren(...free.map((project) => new Option(project.name, project.id)));
    byId("groupProjectAdd").disabled = !free.length;
  }

  async function messages() {
    const group = current;
    const rows = await attempt(client().from("ice_group_messages").select("id, user_id, content").eq("group_id", group.id).order("id", { ascending: false }).limit(100), "No se pudo cargar el chat.");
    if (!rows || current !== group) return;
    const people = await attempt(client().from("ice_profiles").select("user_id, username").in("user_id", [...new Set(rows.map((row) => row.user_id))]), "No se pudo cargar el chat.");
    if (!people || current !== group) return;
    const names = new Map(people.map((row) => [row.user_id, row.username]));
    byId("groupMessages").replaceChildren(...rows.reverse().map((row) => {
      const mine = row.user_id === me();
      const bubble = node("div", "bubble bubble--" + (mine ? "user" : "assistant"));
      if (!mine) bubble.append(node("strong", "bubble-author", names.get(row.user_id) ?? "antiguo miembro"));
      bubble.append(node("span", "", row.content));
      return bubble;
    }));
    byId("groupMessages").scrollTop = byId("groupMessages").scrollHeight;
  }

  function listen(on) {
    if (channel) { client().removeChannel(channel); channel = null; }
    if (!on) return;
    channel = client().channel("grupo");
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "ice_group_messages" }, () => { if (current) messages(); });
    channel.subscribe();
  }

  byId("groupForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = byId("groupName").value.trim();
    if (!name) { say("Escribe el nombre del grupo.", true); return; }
    const data = await attempt(client().from("ice_groups").insert({ name, description: byId("groupDescription").value.trim() }).select("id, name, description, owner_id").single(), "No se pudo crear el grupo.");
    if (!data) return;
    byId("groupForm").reset();
    home(data.id);
  });
  byId("groupInvite").addEventListener("submit", async (event) => {
    event.preventDefault();
    const group = current;
    const name = byId("groupInviteName").value.trim();
    if (!name) return;
    const { data: id, error } = await client().rpc("find_user", { p_username: name });
    if (error || !id) { say("No existe nadie con ese nombre de usuario.", true); return; }
    const added = await client().from("ice_group_members").insert({ group_id: group.id, user_id: id });
    if (added.error) { say("No se pudo invitar (¿ya está en el grupo?).", true); return; }
    byId("groupInviteName").value = "";
    say("Invitación enviada. La verá en su sección Grupos.");
    detail();
  });
  byId("groupProjectAdd").addEventListener("click", async () => {
    const project_id = byId("groupProjectPick").value;
    if (!project_id || !confirm("Todos los miembros podrán ver y editar este proyecto. ¿Añadirlo?")) return;
    await attempt(client().from("ice_group_projects").insert({ group_id: current.id, project_id }), "No se pudo añadir.");
    detail();
  });
  byId("groupSend").addEventListener("submit", async (event) => {
    event.preventDefault();
    const content = byId("groupMessage").value.trim();
    if (!content) return;
    if (!await attempt(client().from("ice_group_messages").insert({ group_id: current.id, content }), "No se pudo enviar.")) return;
    byId("groupMessage").value = "";
    messages();
  });
  byId("groupLeave").addEventListener("click", async () => {
    const group = current;
    const owner = group.owner_id === me();
    if (!confirm(owner ? `¿Eliminar el grupo "${group.name}" y su chat?` : "¿Salir del grupo?")) return;
    const query = owner ? client().from("ice_groups").delete().eq("id", group.id) : client().from("ice_group_members").delete().eq("group_id", group.id).eq("user_id", me());
    if (!await attempt(query, "No se pudo completar.")) return;
    listen(false);
    home();
  });
  byId("groupBack").addEventListener("click", () => { listen(false); say(""); home(); });

  wide.addEventListener("change", () => { if (current) byId("groupHome").hidden = !wide.matches; });

  window.IceGroups = {
    show(view) {
      if (view !== "groups") { listen(false); return; }
      if (window.IceCode?.user) { say(""); home(); }
    },
    reset() {
      generation += 1;
      current = null;
      listen(false);
      for (const id of ["groupList", "groupProjects", "groupMembers", "groupMessages", "groupProjectPick"]) byId(id).replaceChildren();
      for (const id of ["groupTitle", "groupAbout", "groupStatus"]) byId(id).textContent = "";
      for (const id of ["groupForm", "groupInvite", "groupSend"]) byId(id).reset();
    }
  };
})();
