/* Ejecuta un proyecto dentro de un iframe aislado (origen "null"). */
(() => {
  "use strict";
  // Sin aislamiento, el código de un proyecto podría leer la sesión de IceGloo.
  if (window.origin !== "null" || window.parent === window) {
    document.body.textContent = "Esta página solo funciona dentro de IceGloo.";
    return;
  }
  const host = window.parent;
  const send = (message) => host.postMessage({ ice: true, ...message }, "*");

  const MIME = { html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript", ts: "text/javascript", json: "application/json", svg: "image/svg+xml", md: "text/markdown", py: "text/x-python", txt: "text/plain" };
  const ext = (name) => name.split(".").pop().toLowerCase();
  const mime = (name) => MIME[ext(name)] || "text/plain";
  let files = {};
  const has = (name) => name !== null && Object.prototype.hasOwnProperty.call(files, name);

  function resolve(reference, from) {
    try {
      const url = new URL(reference, "https://ice.local/" + from);
      return url.origin === "https://ice.local" ? decodeURIComponent(url.pathname.slice(1)) : null;
    } catch { return null; }
  }
  const dataUrl = (name, text) => files[name].startsWith("data:") && text === undefined
    ? files[name]
    : `data:${mime(name)};charset=utf-8,${encodeURIComponent(text ?? files[name])}`;

  function css(text, from, seen = new Set()) {
    return text
      .replace(/@import\s+(?:url\()?\s*["']([^"']+)["']\s*\)?\s*;/g, (all, ref) => {
        const name = resolve(ref, from);
        if (!has(name)) return all;
        if (seen.has(name)) return "";
        seen.add(name);
        return css(files[name], name, seen);
      })
      .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (all, quote, ref) => {
        const name = resolve(ref, from);
        return has(name) ? `url("${dataUrl(name)}")` : all;
      });
  }

  const loadScript = (src) => new Promise((done, fail) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = done;
    script.onerror = () => fail(new Error("No se pudo cargar " + src));
    document.head.append(script);
  });

  function compile(code, name) {
    if (ext(name) !== "ts") return code;
    return window.Babel.transform(code, { filename: name, presets: ["typescript"] }).code;
  }

  // Los import relativos se convierten en nombres "@ice/archivo" resueltos con un import map.
  function moduleCode(code, from) {
    return code.replace(/(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{0,2}\/[^"']+)\2/g, (all, head, quote, ref) => {
      let name = resolve(ref, from);
      if (name !== null && !has(name)) name = [name + ".js", name + ".ts"].find(has) ?? name;
      return has(name) ? `${head}${quote}@ice/${name}${quote}` : all;
    });
  }

  // Se serializa dentro de la página: sustituye localStorage, fetch y los enlaces internos.
  function bootstrap(seed, sources, entry) {
    const post = (message) => window.parent.postMessage(Object.assign({ ice: true }, message), "*");
    function makeStorage(initial, persist) {
      const data = new Map(Object.entries(initial));
      const save = () => persist && post({ type: "storage", data: Object.fromEntries(data) });
      const api = {
        getItem: (key) => data.has(String(key)) ? data.get(String(key)) : null,
        setItem: (key, value) => { data.set(String(key), String(value)); save(); },
        removeItem: (key) => { data.delete(String(key)); save(); },
        clear: () => { data.clear(); save(); },
        key: (index) => Array.from(data.keys())[index] ?? null
      };
      return new Proxy(api, {
        get: (target, prop) => prop === "length" ? data.size : prop in target ? target[prop] : data.get(prop),
        set: (target, prop, value) => { api.setItem(prop, value); return true; },
        deleteProperty: (target, prop) => { api.removeItem(prop); return true; },
        has: (target, prop) => prop in target || data.has(prop),
        ownKeys: () => Array.from(data.keys()),
        getOwnPropertyDescriptor: (target, prop) => data.has(prop) ? { value: data.get(prop), enumerable: true, configurable: true, writable: true } : undefined
      });
    }
    Object.defineProperty(window, "localStorage", { configurable: true, value: makeStorage(seed, true) });
    Object.defineProperty(window, "sessionStorage", { configurable: true, value: makeStorage({}, false) });

    const local = (reference) => {
      try {
        const url = new URL(reference, "https://ice.local/" + entry);
        const name = decodeURIComponent(url.pathname.slice(1));
        return url.origin === "https://ice.local" && Object.prototype.hasOwnProperty.call(sources, name) ? name : null;
      } catch { return null; }
    };
    const realFetch = window.fetch.bind(window);
    window.fetch = (input, options) => {
      const name = typeof input === "string" ? local(input) : null;
      if (name === null) return realFetch(input, options);
      if (sources[name].startsWith("data:")) return realFetch(sources[name]);
      const type = name.endsWith(".json") ? "application/json" : "text/plain";
      return Promise.resolve(new Response(sources[name], { headers: { "Content-Type": type + ";charset=utf-8" } }));
    };
    window.addEventListener("click", (event) => {
      const link = event.target.closest && event.target.closest("a[href]");
      if (!link || event.defaultPrevented) return;
      const href = link.getAttribute("href");
      if (href.startsWith("#")) {
        event.preventDefault();
        const id = decodeURIComponent(href.slice(1));
        const target = document.getElementById(id);
        if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
        return;
      }
      const name = local(href);
      if (name !== null) { event.preventDefault(); post({ type: "navigate", path: name }); }
      else if (/^https?:/i.test(href)) { link.target = "_blank"; link.rel = "noopener"; }
    });
    window.addEventListener("error", (event) => post({ type: "error", message: String(event.message) }));
  }

  const inlineJson = (value) => JSON.stringify(value).replace(/</g, "\\u003c");
  const safeScript = (code) => code.replace(/<\/(script)/gi, "<\\/$1");

  async function build(entry, storage) {
    let source = files[entry];
    if (ext(entry) === "md") {
      await loadScript("https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js");
      source = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><body style="font-family:system-ui;max-width:720px;margin:auto;padding:20px">${window.marked.parse(source)}</body>`;
    } else if (ext(entry) === "svg") {
      source = `<body style="margin:0">${source}</body>`;
    } else if (ext(entry) === "py") {
      source = `<body><pre id="salida"></pre><script type="text/python" src="/${entry}"><\/script></body>`;
    } else if (!["html", "htm"].includes(ext(entry))) {
      const tag = ext(entry) === "css" ? `<link rel="stylesheet" href="/${entry}">` : `<script type="module" src="/${entry}"><\/script>`;
      source = `<body>${tag}</body>`;
    }
    const page = new DOMParser().parseFromString(source, "text/html");
    if (Object.keys(files).some((name) => ext(name) === "ts")) await loadScript("https://cdn.jsdelivr.net/npm/@babel/standalone@7.26.4/babel.min.js");

    for (const link of page.querySelectorAll('link[rel="stylesheet"][href]')) {
      const name = resolve(link.getAttribute("href"), entry);
      if (!has(name)) continue;
      const style = page.createElement("style");
      style.textContent = css(files[name], name);
      link.replaceWith(style);
    }
    for (const style of page.querySelectorAll("style")) style.textContent = css(style.textContent, entry);
    for (const element of page.querySelectorAll("img[src],source[src],audio[src],video[src],link[href]")) {
      const attribute = element.hasAttribute("src") ? "src" : "href";
      const name = resolve(element.getAttribute(attribute), entry);
      if (has(name)) element.setAttribute(attribute, dataUrl(name));
    }

    const python = [];
    const deferred = [];
    let usesModules = false;
    for (const script of page.querySelectorAll("script")) {
      const name = script.hasAttribute("src") ? resolve(script.getAttribute("src"), entry) : null;
      const type = (script.getAttribute("type") || "").toLowerCase();
      if (type === "text/python") {
        python.push(has(name) ? files[name] : script.textContent);
        script.remove();
        continue;
      }
      if (type === "module") usesModules = true;
      if (type === "text/typescript") {
        script.textContent = safeScript(window.Babel.transform(script.textContent, { filename: "inline.ts", presets: ["typescript"] }).code);
        script.removeAttribute("type");
        continue;
      }
      if (!has(name)) {
        if (type === "module") script.textContent = safeScript(moduleCode(script.textContent, entry));
        continue;
      }
      script.removeAttribute("src");
      if (type === "module") {
        script.textContent = `import "@ice/${name}";`;
      } else {
        script.textContent = safeScript(compile(files[name], name));
        // Un script en línea ignora defer: se mueve al final para conservar el orden.
        if (script.hasAttribute("defer")) deferred.push(script);
      }
    }
    for (const script of deferred) page.body.append(script);

    if (usesModules) {
      const imports = {};
      for (const name of Object.keys(files)) {
        if (["js", "mjs", "ts"].includes(ext(name))) imports["@ice/" + name] = dataUrl(name, moduleCode(compile(files[name], name), name));
        if (ext(name) === "json") imports["@ice/" + name] = dataUrl(name);
      }
      const map = page.createElement("script");
      map.type = "importmap";
      map.textContent = inlineJson({ imports });
      page.head.prepend(map);
    }
    if (python.length) {
      const loader = page.createElement("script");
      loader.textContent = `(async () => {
        const load = (src) => new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s); });
        await load("https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js");
        const out = (text) => { const box = document.getElementById("salida"); if (box) box.textContent += text + "\\n"; else console.log(text); };
        const py = await loadPyodide({ stdout: out, stderr: out });
        for (const code of ${inlineJson(python)}) { await py.loadPackagesFromImports(code); await py.runPythonAsync(code); }
        window.dispatchEvent(new Event("python-ready"));
      })().catch((error) => { window.parent.postMessage({ ice: true, type: "error", message: String(error.message || error) }, "*"); });`;
      page.body.append(loader);
    }

    const boot = page.createElement("script");
    boot.textContent = safeScript(`(${bootstrap.toString()})(${inlineJson(storage)}, ${inlineJson(files)}, ${inlineJson(entry)});`);
    page.head.prepend(boot);
    return "<!doctype html>\n" + page.documentElement.outerHTML;
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== host || event.data?.type !== "run") return;
    files = event.data.files || {};
    const entry = has(event.data.entry) ? event.data.entry : "index.html";
    try {
      if (!has(entry)) throw new Error("No existe el archivo principal.");
      const html = await build(entry, event.data.storage || {});
      document.open();
      document.write(html);
      document.close();
    } catch (error) {
      document.body.textContent = "No se pudo abrir: " + error.message;
      send({ type: "error", message: error.message });
    }
  });
  send({ type: "ready" });
})();
