(() => {
  "use strict";

  const { byId } = window.IceUI;
  const platform = window.IcePlataforma;
  const authPanel = byId("authPanel");
  const status = byId("authStatus");
  const authTitle = byId("authTitle");
  const authSubtitle = byId("authSubtitle");
  const oauthDivider = byId("oauthDivider");
  const googleOAuthButton = byId("googleOAuthButton");
  const storageKey = "icegloo-auth-session";
  const forms = {
    login: byId("loginForm"),
    register: byId("registerForm"),
    recover: byId("recoverForm"),
    updatePassword: byId("updatePasswordForm")
  };

  byId("landingVersion").textContent = platform.version;

  const safeStorage = {
    read(store, key) {
      try { return store.getItem(key); } catch { return null; }
    },
    write(store, key, value) {
      try { store.setItem(key, value); return true; } catch { return false; }
    },
    remove(store, key) {
      try { store.removeItem(key); } catch {}
    }
  };
  const browserStores = {
    local: (() => { try { return window.localStorage; } catch { return null; } })(),
    session: (() => { try { return window.sessionStorage; } catch { return null; } })()
  };

  // «Mantener sesión iniciada»: sin marcar, la sesión dura hasta cerrar la pestaña o la app.
  const REMEMBER = "icegloo-remember";
  const remembered = () => safeStorage.read(browserStores.local, REMEMBER) !== "0";
  const remember = () => safeStorage.write(browserStores.local, REMEMBER, byId("rememberMe").checked ? "1" : "0");
  const sessionStorageAdapter = {
    getItem: (key) => safeStorage.read(browserStores.session, key) ?? safeStorage.read(browserStores.local, key),
    setItem(key, value) {
      const [first, second] = remembered() ? [browserStores.local, browserStores.session] : [browserStores.session, browserStores.local];
      if (safeStorage.write(first, key, value)) safeStorage.remove(second, key); else safeStorage.write(second, key, value);
    },
    removeItem(key) {
      safeStorage.remove(browserStores.local, key);
      safeStorage.remove(browserStores.session, key);
    }
  };

  let supabase = null;
  let mail = null; // cliente para los enlaces que llegan por correo
  let recoveryMode = false;
  let currentSession = null;

  function setStatus(message = "", tone = "info") {
    status.textContent = message;
    if (message) status.dataset.tone = tone;
    else delete status.dataset.tone;
  }

  function setAccountStatus(message = "", tone = "info") {
    const accountStatus = byId("accountStatus");
    accountStatus.textContent = message;
    if (message) accountStatus.dataset.tone = tone;
    else delete accountStatus.dataset.tone;
  }

  function setMode(mode, { focus = true, message = "", tone = "info" } = {}) {
    const visibleForm = forms[mode];
    if (!visibleForm) return;

    for (const [name, form] of Object.entries(forms)) form.hidden = name !== mode;
    const tabs = document.querySelector(".auth-tabs");
    tabs.hidden = mode === "recover" || mode === "updatePassword";
    for (const tab of document.querySelectorAll(".auth-tab")) {
      const active = tab.dataset.mode === mode;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-pressed", String(active));
    }
    const showOAuth = mode === "login" || mode === "register";
    oauthDivider.hidden = !showOAuth;
    googleOAuthButton.hidden = !showOAuth;
    byId("rememberRow").hidden = !showOAuth;

    const headings = {
      login: ["Bienvenido a IceGloo", "Inicia sesión para acceder a tu espacio de trabajo"],
      register: ["Crea tu cuenta", "Empieza gratis con tu correo electrónico"],
      recover: ["Recupera tu acceso", "Te enviaremos un enlace si la cuenta puede recibirlo"],
      updatePassword: ["Elige una clave nueva", "Guarda una contraseña segura para volver a entrar"]
    };
    authTitle.textContent = headings[mode][0];
    authSubtitle.textContent = headings[mode][1];
    setStatus(message, tone);

    if (focus) window.requestAnimationFrame(() => visibleForm.querySelector("input")?.focus({ preventScroll: true }));
  }

  function renderSession(session) {
    currentSession = session;
    if (recoveryMode) {
      authPanel.hidden = false;
      window.IceCode?.unmount();
      setMode("updatePassword", { focus: false, message: "Enlace válido. Elige una contraseña nueva.", tone: "success" });
      return;
    }

    const user = session?.user;
    // Si se inició sesión para conectar una IA, se vuelve a la página de permiso.
    const pending = user && safeStorage.read(browserStores.session, "icegloo-oauth-request");
    if (pending) {
      safeStorage.remove(browserStores.session, "icegloo-oauth-request");
      if (/^[0-9a-f-]{36}$/.test(pending)) { window.location.replace("oauth.html?request=" + pending); return; }
    }
    authPanel.hidden = Boolean(user);
    if (user) {
      setStatus("");
      setAccountStatus("");
      window.IceCode?.mount(supabase, user);
    } else {
      window.IceCode?.unmount();
      setMode("login", { focus: false });
    }
  }

  function userFacingError(error, action) {
    const message = String(error?.message || "").toLowerCase();
    const statusCode = Number(error?.status || 0);
    if (statusCode === 429 || /rate limit|too many requests|over_email_send_rate_limit/.test(message)) {
      return "Has hecho varios intentos. Espera un momento y vuelve a probar.";
    }
    if (/password should be at least|weak password|password is too short/.test(message)) {
      return "La contraseña debe tener al menos 12 caracteres.";
    }
    if (action === "login" && (/invalid login credentials|invalid credentials|user not found/.test(message) || statusCode === 400)) {
      return "No se pudo iniciar sesión. Revisa el correo y la contraseña.";
    }
    if (/email not confirmed/.test(message)) return "Confirma tu correo desde el enlace que te enviamos y vuelve a entrar.";
    if (action === "oauth" && /unsupported provider|provider.*(disabled|not enabled)|google.*(disabled|not enabled)/.test(message)) {
      return "El acceso con Google aún no está activado en Supabase.";
    }
    if (/network|fetch|failed to fetch/.test(message)) return "No hay conexión con el servicio. Revisa internet e inténtalo otra vez.";
    return "No se pudo completar la solicitud. Inténtalo de nuevo en unos minutos.";
  }

  function setBusy(form, busy) {
    const button = form.querySelector("button[type=submit]");
    if (!button) return;
    if (busy) {
      button.dataset.previousText = button.querySelector("span")?.textContent || button.textContent.trim();
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      if (button.querySelector("span")) button.querySelector("span").textContent = "Un momento…";
    } else {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      const label = button.querySelector("span");
      if (label && button.dataset.previousText) label.textContent = button.dataset.previousText;
      delete button.dataset.previousText;
    }
  }

  function disableAuth(message) {
    for (const form of Object.values(forms)) {
      for (const button of form.querySelectorAll("button[type=submit]")) button.disabled = true;
    }
    googleOAuthButton.disabled = true;
    setStatus(message, "error");
  }

  async function handleGoogleOAuth() {
    if (!supabase) return;
    remember();
    googleOAuthButton.disabled = true;
    googleOAuthButton.setAttribute("aria-busy", "true");
    setStatus("Conectando con Google…", "info");
    try {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: platform.webUrl(),
          queryParams: { prompt: "select_account" },
          skipBrowserRedirect: platform.native
        }
      });
      if (error) throw error;
      if (platform.native) {
        // Google no permite iniciar sesión dentro de una app: se abre el navegador del sistema.
        await platform.open(data.url);
        setStatus("Termina de entrar en el navegador. Volverás aquí solo.", "info");
        releaseGoogle();
      }
    } catch (error) {
      setStatus(userFacingError(error, "oauth"), "error");
      releaseGoogle();
    }
  }

  function releaseGoogle() {
    googleOAuthButton.disabled = false;
    googleOAuthButton.removeAttribute("aria-busy");
  }

  // Vuelta del navegador a la app: el código solo vale en el dispositivo que lo pidió.
  async function finishLogin({ code }) {
    if (!code) { setStatus("No se completó el acceso con Google.", "error"); return; }
    setStatus("Comprobando tu acceso…", "info");
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) setStatus("Ese acceso ya no es válido. Vuelve a intentarlo.", "error");
    else setStatus("Acceso confirmado.", "success");
  }

  // En la web: un "code" en la dirección lo pidió una app. Se le devuelve.
  function returnToApp() {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("code");
    if (platform.native || !/^[\w-]{8,256}$/.test(code ?? "")) return false;
    url.search = "";
    history.replaceState(null, "", url);
    const link = byId("returnToAppLink");
    link.href = "icegloo://login?code=" + code;
    byId("returnToApp").hidden = false;
    window.location.href = link.href;
    return true;
  }

  async function handleLogin(event) {
    event.preventDefault();
    const form = forms.login;
    if (!form.reportValidity()) return;
    // Las cuentas de administración entran con su identificador: admin1 … admin8.
    let email = byId("loginEmail").value.trim();
    if (/^admin[1-8]$/i.test(email)) email = email.toLowerCase() + "@admin.icegloo.invalid";
    else if (!/^[^@\s]+@[^@\s]+$/.test(email)) { setStatus("Escribe un correo válido.", "error"); return; }
    const password = byId("loginPassword").value;
    remember();
    setBusy(form, true);
    setStatus("Comprobando tu acceso…", "info");
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      byId("loginPassword").value = "";
      setStatus("Acceso confirmado.", "success");
    } catch (error) {
      setStatus(userFacingError(error, "login"), "error");
    } finally {
      setBusy(form, false);
    }
  }

  async function handleRegister(event) {
    event.preventDefault();
    const form = forms.register;
    if (!form.reportValidity()) return;
    remember();
    const email = byId("registerEmail").value.trim();
    const password = byId("registerPassword").value;
    const username = byId("registerUsername").value.trim().toLowerCase();
    setBusy(form, true);
    setStatus("Creando tu cuenta…", "info");
    try {
      const free = await supabase.rpc("username_available", { p_username: username });
      if (free.error) throw free.error;
      if (!free.data) { setStatus("Ese nombre de usuario ya está en uso.", "error"); return; }
      const { data, error } = await mail.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: platform.webUrl(), data: { username } }
      });
      if (error) throw error;
      byId("registerPassword").value = "";
      if (data.session) {
        if (mail !== supabase) await supabase.auth.setSession(data.session);
        setStatus("Tu cuenta está lista.", "success");
      } else {
        setMode("login", { focus: false, message: "Si el correo puede registrarse, te enviaremos un enlace de verificación. Revisa tu bandeja de entrada.", tone: "success" });
      }
    } catch (error) {
      setStatus(userFacingError(error, "register"), "error");
    } finally {
      setBusy(form, false);
    }
  }

  async function handleRecovery(event) {
    event.preventDefault();
    const form = forms.recover;
    if (!form.reportValidity()) return;
    const email = byId("recoverEmail").value.trim();
    setBusy(form, true);
    setStatus("Solicitando el enlace…", "info");
    try {
      const { error } = await mail.auth.resetPasswordForEmail(email, { redirectTo: platform.webUrl() });
      if (error) throw error;
      setMode("recover", { focus: false, message: "Si el correo corresponde a una cuenta, enviaremos instrucciones para recuperar el acceso.", tone: "success" });
    } catch (error) {
      setStatus(userFacingError(error, "recover"), "error");
    } finally {
      setBusy(form, false);
    }
  }

  async function handlePasswordUpdate(event) {
    event.preventDefault();
    const form = forms.updatePassword;
    if (!form.reportValidity()) return;
    if (!currentSession) {
      recoveryMode = false;
      setMode("login", { message: "Ese enlace ya no es válido. Solicita otro enlace de recuperación.", tone: "error" });
      return;
    }
    const password = byId("newPassword").value;
    setBusy(form, true);
    setStatus("Guardando la contraseña nueva…", "info");
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      byId("newPassword").value = "";
      recoveryMode = false;
      setStatus("");
      renderSession(currentSession);
      setAccountStatus("Contraseña actualizada. Ya puedes continuar.", "success");
    } catch (error) {
      setStatus(userFacingError(error, "update-password"), "error");
    } finally {
      setBusy(form, false);
    }
  }

  async function handleSignOut() {
    const button = byId("signOutButton");
    button.disabled = true;
    try {
      await window.IceCode?.flushSave();
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    } catch {
      setAccountStatus("No se pudo cerrar la sesión. Comprueba la conexión e inténtalo de nuevo.", "error");
    } finally {
      button.disabled = false;
    }
  }

  for (const button of document.querySelectorAll("[data-mode]")) {
    button.addEventListener("click", () => {
      const mode = button.dataset.mode;
      recoveryMode = mode === "updatePassword";
      setMode(mode);
      if (button.closest(".lp-cta")) document.querySelector(".auth-card").scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
  for (const button of document.querySelectorAll("[data-password-target]")) {
    button.addEventListener("click", () => {
      const input = byId(button.dataset.passwordTarget);
      const reveal = input.type === "password";
      input.type = reveal ? "text" : "password";
      button.textContent = reveal ? "Ocultar" : "Mostrar";
      button.setAttribute("aria-label", reveal ? "Ocultar contraseña" : "Mostrar contraseña");
      button.setAttribute("aria-pressed", String(reveal));
    });
  }

  forms.login.addEventListener("submit", handleLogin);
  forms.register.addEventListener("submit", handleRegister);
  forms.recover.addEventListener("submit", handleRecovery);
  forms.updatePassword.addEventListener("submit", handlePasswordUpdate);
  googleOAuthButton.addEventListener("click", handleGoogleOAuth);

  // Conexión, y la app para el sistema de quien visita la portada.
  const online = () => {
    byId("net").textContent = navigator.onLine ? "● En línea" : "○ Sin conexión";
    byId("net").toggleAttribute("data-off", !navigator.onLine);
  };
  online();
  window.addEventListener("online", online);
  window.addEventListener("offline", online);
  const system = platform.native ? null : /Android/.test(navigator.userAgent) ? "android" : /Windows/.test(navigator.userAgent) ? "windows" : null;
  if (system) platform.release().then((latest) => {
    if (!latest?.[system]) return;
    byId("landingDownload").href = latest[system];
    byId("landingDownload").textContent = system === "android" ? "Descargar para Android" : "Descargar para Windows";
    byId("landingDownload").hidden = false;
  });
  byId("signOutButton").addEventListener("click", handleSignOut);

  const config = window.ICEGLOO_CONFIG;
  if (!window.supabase?.createClient || !config?.supabaseUrl || !config?.supabasePublishableKey) {
    disableAuth("No se pudo iniciar el servicio de acceso. Comprueba la conexión y la configuración de IceGloo.");
    return;
  }

  supabase = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: {
      storage: sessionStorageAdapter,
      storageKey,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: !platform.native,
      flowType: platform.native ? "pkce" : "implicit"
    }
  });
  // Los correos se abren en cualquier dispositivo, así que su enlace no puede depender de esta app.
  mail = platform.native
    ? window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, { auth: { storageKey: storageKey + "-correo", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    : supabase;

  window.iceClient = supabase;
  returnToApp();
  platform.listenLogin(finishLogin);
  window.IceStore?.openFromHash();

  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      recoveryMode = true;
      renderSession(session);
      return;
    }
    if (event === "SIGNED_OUT") recoveryMode = false;
    renderSession(session);
  });

  supabase.auth.getSession().then(({ data, error }) => {
    if (error) {
      renderSession(null);
      setStatus("No se pudo comprobar la sesión. Puedes volver a iniciar sesión.", "error");
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (params.get("type") === "recovery" && !data.session) {
      recoveryMode = false;
      renderSession(null);
      setStatus("El enlace de recuperación ya no es válido. Solicita uno nuevo.", "error");
      return;
    }
    if (params.get("type") === "recovery") recoveryMode = true;
    renderSession(data.session);
  }).catch(() => {
    renderSession(null);
    setStatus("No se pudo comprobar la sesión. Puedes volver a iniciar sesión.", "error");
  });

  if (!platform.native && "serviceWorker" in navigator && window.isSecureContext) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}), { once: true });
  }
})();

