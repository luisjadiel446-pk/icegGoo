/* Utilidades compartidas por todas las secciones. Se carga antes que ellas. */
window.IceUI = (() => {
  "use strict";
  const byId = (id) => document.getElementById(id);

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function button(text, className, action) {
    const element = node("button", className, text);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }

  // Llama a una función del servidor con la sesión actual.
  async function server(url, body) {
    const { data } = await window.iceClient.auth.getSession();
    let response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session?.access_token },
        body: JSON.stringify(body)
      });
    } catch { throw new Error("No hay conexión con el servidor."); }
    const result = await response.json().catch(() => null);
    if (!response.ok || result === null) throw new Error(result?.error || "El servidor no respondió.");
    return result;
  }
  const edge = (name, body) => server(`${window.ICEGLOO_CONFIG.supabaseUrl}/functions/v1/${name}`, body);

  return { byId, node, button, server, edge };
})();
