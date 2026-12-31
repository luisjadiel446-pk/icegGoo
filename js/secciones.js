/* Biblioteca, Novedades y Cuenta. */
(() => {
  "use strict";
  const { byId, node, button } = window.IceUI;

  // Al publicar cambios se añade una versión arriba.
  const NEWS = [
    ["2.0", "31 dic 2026", ["Diseño nuevo en toda la aplicación.", "Apps para Windows y Android.", "Pantallas de Inicio, Colaborar, Analíticas e Historial.", "Vista previa en vivo en Studio.", "Aprueba los comandos de tus IA desde la app (icegloo terminal --web).", "Si falla la conexión, Studio reintenta guardar."]],
    ["1.3", "31 dic 2026", ["Crea un programa de Windows (.exe) de tu proyecto desde Studio.", "Cupo compartido cada 3 días: 1 de Windows o 2 APK de Android."]],
    ["1.2", "30 dic 2026", ["Crea un APK de tu proyecto desde Studio (2 cada 3 días)."]],
    ["1.1", "30 dic 2026", ["La terminal ya no aísla por defecto (se activa con --aislar).", "Las IA pueden dejar servidores encendidos y apagarlos, con tu permiso.", "Sin límite de 2 minutos."]],
    ["1.0", "30 dic 2026", ["Cuentas de administración protegidas."]],
    ["0.9", "30 dic 2026", ["Secciones nuevas: Biblioteca, Grupos, Novedades y Cuenta.", "Nombre de usuario y foto de perfil.", "Cambio de correo y de clave."]],
    ["0.8", "30 dic 2026", ["Conectores rediseñado, con atajos para conectar cada IA y la terminal."]],
    ["0.7", "30 dic 2026", ["Las IA pueden pedir comandos en tu terminal; tú apruebas cada uno."]],
    ["0.6", "29 dic 2026", ["El equipo de IA trabaja por proyecto.", "Studio nuevo con explorador, pestañas y chat."]],
    ["0.5", "29 dic 2026", ["Guía para las IA.", "Borrar, renombrar y publicar APK desde los conectores y la terminal."]],
    ["0.4", "28 dic 2026", ["Equipo de IA con memoria, tareas, historial y chat en tiempo real.", "IA por API."]],
    ["0.3", "28 dic 2026", ["Chat y conector MCP propio con inicio de sesión."]],
    ["0.2", "27 dic 2026", ["Visor completo, apartados en la Store y proyectos Team."]],
    ["0.1", "27 dic 2026", ["Studio, Store y publicación de páginas."]],
  ];
  byId("newsList").replaceChildren(...NEWS.map(([version, date, changes]) => {
    const card = node("article", "box");
    const list = node("ul");
    list.append(...changes.map((change) => node("li", "", change)));
    card.append(node("h2", "", "Versión " + version), node("p", "muted", date), list);
    return card;
  }));

  let client = null;
  let user = null;
  let profile = null;

  // Foto o inicial.
  function paint(element, person) {
    element.replaceChildren();
    if (person?.avatar) {
      const image = node("img");
      image.alt = "";
      image.src = client.storage.from("avatars").getPublicUrl(person.avatar).data.publicUrl;
      element.append(image);
    } else element.textContent = (person?.username || "?")[0].toUpperCase();
  }

  const say = (text, error = false) => {
    byId("profileStatus").textContent = text;
    byId("profileStatus").classList.toggle("error", error);
  };

  async function loadProfile() {
    const owner = user;
    const { data, error } = await client.from("ice_profiles").select("user_id, username, avatar, created_at").eq("user_id", owner.id).maybeSingle();
    if (user !== owner) return;
    if (error || !data) { say("No se pudo cargar tu perfil.", true); return; }
    profile = data;
    renderProfile();
  }

  function renderProfile() {
    byId("userName").textContent = profile.username;
    byId("accountName").textContent = profile.username;
    byId("usernameInput").value = profile.username;
    paint(byId("userAvatar"), profile);
    paint(byId("accountAvatar"), profile);
    byId("avatarRemove").hidden = !profile.avatar;
  }

  const hasPassword = () => (user.identities || []).some((identity) => identity.provider === "email");

  async function showAccount() {
    say("");
    // Correo actualizado si se confirmó un cambio.
    const { data } = await client.auth.getUser();
    if (data?.user && user?.id === data.user.id) user = data.user;
    if (!user) return;
    const google = (user.identities || []).some((identity) => identity.provider === "google");
    byId("accountDetails").textContent = [
      user.email,
      "Cuenta creada el " + new Date(user.created_at).toLocaleDateString("es"),
      "Acceso con " + [hasPassword() && "correo y clave", google && "Google"].filter(Boolean).join(" y "),
      user.new_email ? "Cambio pendiente de confirmar: " + user.new_email : "",
    ].filter(Boolean).join("\n");
    byId("currentPassword").hidden = !hasPassword();
    loadProfile();
  }

  async function saveUsername(event) {
    event.preventDefault();
    const username = byId("usernameInput").value.trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) { say("Usa de 3 a 20 letras, números, punto o guion bajo.", true); return; }
    const { error } = await client.from("ice_profiles").update({ username }).eq("user_id", user.id);
    if (error) { say(error.code === "23505" ? "Ese nombre ya está en uso." : "No se pudo guardar.", true); return; }
    await loadProfile();
    say("Nombre guardado.");
  }

  // La foto se recorta y reduce en el dispositivo antes de subirla.
  async function shrink(file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    const canvas = node("canvas");
    canvas.width = canvas.height = 256;
    canvas.getContext("2d").drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 256, 256);
    image.close();
    return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("imagen")), "image/jpeg", 0.85));
  }

  async function setAvatar(file) {
    if (!profile) return;
    const old = profile.avatar;
    say("Guardando la foto…");
    try {
      let path = null;
      if (file) {
        path = `${user.id}/${crypto.randomUUID()}.jpg`;
        const upload = await client.storage.from("avatars").upload(path, await shrink(file), { contentType: "image/jpeg" });
        if (upload.error) throw upload.error;
      }
      const { error } = await client.from("ice_profiles").update({ avatar: path }).eq("user_id", user.id);
      if (error) throw error;
      if (old) await client.storage.from("avatars").remove([old]);
      await loadProfile();
      say(file ? "Foto guardada." : "Foto quitada.");
    } catch { say("No se pudo cambiar la foto. Prueba con otra imagen.", true); }
  }

  async function changeEmail(event) {
    event.preventDefault();
    const email = byId("emailInput").value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email === user.email) { say("Escribe un correo nuevo válido.", true); return; }
    const { error } = await client.auth.updateUser({ email }, { emailRedirectTo: window.IcePlataforma.webUrl() });
    if (error) { say(error.status === 429 ? "Demasiados intentos. Espera un momento." : "No se pudo cambiar el correo.", true); return; }
    byId("emailInput").value = "";
    await showAccount();
    say("Revisa tu correo actual y el nuevo para confirmar el cambio.");
  }

  async function changePassword(event) {
    event.preventDefault();
    const password = byId("nextPassword").value;
    if (password.length < 12) { say("La clave nueva necesita 12 caracteres o más.", true); return; }
    if (hasPassword()) {
      const check = await client.auth.signInWithPassword({ email: user.email, password: byId("currentPassword").value });
      if (check.error) { say("La clave actual no es correcta.", true); return; }
    }
    const { error } = await client.auth.updateUser({ password });
    if (error) { say("No se pudo cambiar la clave. Usa una distinta a la anterior.", true); return; }
    byId("passwordForm").reset();
    say("Clave cambiada.");
  }

  // ---- Biblioteca ----
  async function showLibrary() {
    const owner = user;
    byId("libraryStatus").textContent = "Cargando…";
    const projects = await client.from("ice_code_projects").select("id, owner_id, name, is_team, updated_at").order("updated_at", { ascending: false });
    const items = await client.from("store_items").select("*").eq("owner_id", owner.id).order("created_at", { ascending: false });
    if (user !== owner) return;
    if (projects.error || items.error) { byId("libraryStatus").textContent = "No se pudo cargar tu biblioteca."; return; }
    byId("libraryStatus").textContent = "";
    byId("libraryProjects").replaceChildren(...projects.data.map((project) => {
      const card = node("article", "store-card");
      const kind = project.owner_id !== owner.id ? (project.is_team ? "Team" : "De un grupo") : project.is_team ? "Team" : "Mío";
      card.append(node("span", "tag", kind), node("h3", "", project.name), node("small", "", "Cambiado el " + new Date(project.updated_at).toLocaleDateString("es")));
      const row = node("div", "row");
      row.append(button("Abrir en Studio", "btn btn--main", () => window.IceCode.openById(project.id)));
      card.append(row);
      return card;
    }));
    byId("libraryItems").replaceChildren(...(items.data.length ? items.data.map((item) => {
      const card = node("article", "store-card");
      card.append(node("span", "tag", { web: "Página", juego: "Juego", apk: "APK", windows: "Windows" }[item.category] || item.category), node("h3", "", item.title),
        node("small", "", (item.version ? "Versión " + item.version + " · " : "") + item.downloads + " usos"));
      const row = node("div", "row");
      row.append(button(["apk", "windows"].includes(item.category) ? "Descargar" : "Abrir", "btn", () => window.IceStore.open(item)));
      card.append(row);
      return card;
    }) : [node("p", "muted", "Aún no has publicado nada.")]));
  }

  // ---- Apps: versión actual, descargas y aviso de actualización ----
  async function showApps() {
    const { kind, version, native, release, update, open } = window.IcePlataforma;
    byId("appVersion").textContent = `Estás usando IceGloo ${version} ${{ web: "en la web", android: "para Android", windows: "para Windows" }[kind]}.`;
    if (native) {
      const latest = await update();
      if (!latest) return;
      byId("updateText").textContent = `Hay una versión nueva: ${latest.version}`;
      byId("updateButton").onclick = () => open(latest.url);
      byId("updateNotice").hidden = false;
      return;
    }
    const latest = await release();
    for (const [id, url] of [["windowsDownload", latest?.windows], ["androidDownload", latest?.android]]) {
      byId(id).hidden = !url;
      if (url) byId(id).href = url;
    }
  }

  window.IceSections = {
    paint,
    mount(nextClient, nextUser) {
      showApps();
      client = nextClient;
      user = nextUser;
      byId("userName").textContent = "…";
      loadProfile();
    },
    show(view) {
      if (!user) return;
      if (view === "account") showAccount();
      if (view === "library") showLibrary();
    },
    reset() {
      client = user = profile = null;
      for (const id of ["libraryProjects", "libraryItems", "userAvatar", "accountAvatar"]) byId(id).replaceChildren();
      for (const id of ["userName", "accountName", "accountDetails", "profileStatus", "libraryStatus"]) byId(id).textContent = "";
      for (const id of ["usernameForm", "emailForm", "passwordForm"]) byId(id).reset();
    }
  };

  byId("usernameForm").addEventListener("submit", saveUsername);
  byId("emailForm").addEventListener("submit", changeEmail);
  byId("passwordForm").addEventListener("submit", changePassword);
  byId("avatarInput").addEventListener("change", (event) => { const [file] = event.target.files; event.target.value = ""; if (file) setAvatar(file); });
  byId("avatarRemove").addEventListener("click", () => setAvatar(null));
})();
