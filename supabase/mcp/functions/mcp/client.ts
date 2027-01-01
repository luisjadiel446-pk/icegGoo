// Cliente MCP mínimo (transporte Streamable HTTP): handshake y lista de herramientas.
export class McpError extends Error {}

const VERSION = "2025-06-18";
const MAX_BYTES = 1_000_000;

export function privateAddress(ip: string): boolean {
  // Solo IPv6 global, y sin las que llevan dentro una dirección IPv4 (6to4, Teredo) ni las de documentación.
  if (ip.includes(":")) return !/^[23][0-9a-f]{3}:/i.test(ip) || /^(2002|3fff):|^2001:(0{1,4}|db8)?:/i.test(ip);
  const [a, b] = ip.split(".").map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0)) || !(a >= 0 && b >= 0) ||
    (a === 198 && (b === 18 || b === 19));
}

export function checkUrl(value: unknown): URL {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new McpError("La dirección no es una URL válida."); }
  if (url.protocol !== "https:") throw new McpError("La dirección debe empezar por https://");
  if (url.href.length > 500) throw new McpError("La dirección es demasiado larga.");
  if (url.username || url.password || [...url.searchParams.keys()].some((key) => /key|token|secret|auth|pass/i.test(key))) {
    throw new McpError("No pongas claves ni tokens en la dirección. La autenticación aún no está disponible.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const literal = host.includes(":") || /^\d+(\.\d+){3}$/.test(host);
  if (literal ? privateAddress(host) : !host.includes(".") || /\.(local|localhost|internal|home|lan)$/i.test(host)) {
    throw new McpError("No se permiten direcciones locales ni privadas.");
  }
  return url;
}

/** Pide a la dirección ya comprobada, sin volver a preguntar al DNS: entre medias podría apuntar a la red interna. */
export const pinned = (ip: string, connect = dial) => async (input: URL | string, init: RequestInit = {}): Promise<Response> => {
  const url = new URL(input);
  const conn = await connect(ip, url);
  const close = () => { try { conn.close(); } catch { /* ya cerrada */ } };
  init.signal?.addEventListener("abort", close, { once: true });
  try {
    const body = new TextEncoder().encode(String(init.body ?? ""));
    const headers = new Headers(init.headers);
    headers.set("Host", url.host); headers.set("Content-Length", String(body.length));
    headers.set("Connection", "close"); headers.set("Accept-Encoding", "identity"); headers.set("User-Agent", "IceGloo/1.0");
    const head = new TextEncoder().encode(`${init.method ?? "GET"} ${url.pathname}${url.search} HTTP/1.1\r\n${[...headers].map(([name, value]) => `${name}: ${value}\r\n`).join("")}\r\n`);
    const message = new Uint8Array(head.length + body.length);
    message.set(head); message.set(body, head.length);
    for (let sent = 0; sent < message.length;) sent += await conn.write(message.subarray(sent));
    return await readResponse(conn, close);
  } catch (error) { close(); throw error; }
};

type Conn = { read(into: Uint8Array): Promise<number | null>; write(data: Uint8Array): Promise<number>; close(): void };
async function dial(ip: string, url: URL): Promise<Conn> {
  const tcp = await Deno.connect({ hostname: ip, port: Number(url.port) || 443 });
  // El certificado se comprueba con el nombre de verdad.
  try { return await Deno.startTls(tcp, { hostname: url.hostname }); } catch (error) { try { tcp.close(); } catch { /* ya cerrada */ } throw error; }
}

async function readResponse(conn: Conn, close: () => void): Promise<Response> {
  let buffer = new Uint8Array(0);
  const more = async () => {
    const chunk = new Uint8Array(16_384), size = await conn.read(chunk);
    if (size === null) return false;
    const joined = new Uint8Array(buffer.length + size);
    joined.set(buffer); joined.set(chunk.subarray(0, size), buffer.length); buffer = joined;
    return true;
  };
  const take = (size: number) => { const part = buffer.slice(0, size); buffer = buffer.slice(size); return part; };
  const line = async () => {
    for (;;) {
      const end = buffer.indexOf(10);
      if (end >= 0) return new TextDecoder("latin1").decode(take(end + 1)).replace(/\r?\n$/, "");
      if (buffer.length > 32_768 || !await more()) throw new Error("Respuesta no válida");
    }
  };
  let status = 0, headers = new Headers();
  do {
    status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(await line())?.[1] ?? 0);
    if (status < 100) throw new Error("Respuesta no válida");
    headers = new Headers();
    for (let count = 0, text = await line(); text; text = await line()) {
      if (++count > 200) throw new Error("Respuesta no válida");
      const at = text.indexOf(":");
      if (at > 0) headers.append(text.slice(0, at).trim(), text.slice(at + 1).trim());
    }
  } while (status < 200);

  const chunked = /chunked/i.test(headers.get("transfer-encoding") ?? "");
  let left = chunked ? 0 : headers.has("content-length") ? Number(headers.get("content-length")) : Infinity, first = true;
  if (!(left >= 0)) throw new Error("Respuesta no válida");
  if ([204, 205, 304].includes(status) || (!chunked && left === 0)) { close(); return new Response(null, { status, headers }); }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (chunked && left === 0) {
          if (!first) await line();
          first = false;
          const size = (await line()).split(";")[0].trim();
          if (!/^[0-9a-f]{1,8}$/i.test(size)) throw new Error("Respuesta no válida");
          left = parseInt(size, 16);
          if (left === 0) { close(); controller.close(); return; }
        }
        if (!buffer.length && !await more()) {
          if (left !== Infinity) throw new Error("Respuesta cortada");
          close(); controller.close(); return;
        }
        const part = take(Math.min(left, buffer.length));
        left -= part.length;
        controller.enqueue(part);
        if (!chunked && left === 0) { close(); controller.close(); }
      } catch (error) { close(); controller.error(error); }
    },
    cancel: close,
  });
  return new Response(stream, { status, headers });
}

// Lee JSON o un flujo SSE hasta encontrar la respuesta con el id pedido.
async function readReply(response: Response, id: number): Promise<any> {
  const stream = response.headers.get("content-type")?.includes("text/event-stream");
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (value) {
        size += value.length;
        if (size > MAX_BYTES) throw new McpError("La respuesta del servidor es demasiado grande.");
        text += decoder.decode(value, { stream: true });
      }
      if (stream) {
        const events = text.split(/\r?\n\r?\n/);
        text = done ? "" : events.pop()!;
        for (const event of events) {
          const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
          try { const message = JSON.parse(data); if (message.id === id) return message; } catch { /* evento sin JSON */ }
        }
      }
      if (done) break;
    }
    return stream ? null : JSON.parse(text);
  } finally {
    reader.cancel().catch(() => {});
  }
}

export async function inspect(url: URL, request: typeof fetch = fetch) {
  const signal = AbortSignal.timeout(12_000);
  const headers: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  let counter = 0;

  async function send(method: string, params?: unknown, notification = false) {
    const id = notification ? undefined : ++counter;
    const response = await request(url, {
      method: "POST", headers, signal, redirect: "manual",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    if (response.status === 401 || response.status === 403) throw new McpError("El servidor exige autenticación, que aún no está disponible.");
    if (response.status >= 300) throw new McpError(`El servidor respondió con error ${response.status}. Revisa que sea la URL del MCP.`);
    const session = response.headers.get("mcp-session-id");
    if (session) headers["Mcp-Session-Id"] = session;
    if (notification) { await response.body?.cancel(); return null; }
    const reply = await readReply(response, id!);
    if (!reply?.result) throw new McpError("El servidor no respondió como un servidor MCP.");
    return reply.result;
  }

  try {
    const init = await send("initialize", { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: "IceGloo", version: "1.0" } });
    headers["MCP-Protocol-Version"] = String(init.protocolVersion || VERSION);
    await send("notifications/initialized", undefined, true);
    const tools: { name: string; description: string }[] = [];
    let cursor: string | undefined;
    for (let page = 0; init.capabilities?.tools && page < 5; page++) {
      const result = await send("tools/list", cursor ? { cursor } : {});
      for (const tool of result.tools ?? []) {
        if (tools.length < 100) tools.push({ name: String(tool.name).slice(0, 100), description: String(tool.description ?? "").slice(0, 400) });
      }
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return {
      server_name: String(init.serverInfo?.name ?? "Servidor MCP").slice(0, 100),
      server_version: String(init.serverInfo?.version ?? "").slice(0, 40),
      tools,
    };
  } catch (error) {
    if (error instanceof McpError) throw error;
    if (signal.aborted) throw new McpError("El servidor tardó demasiado en responder.");
    throw new McpError("No se pudo conectar. Revisa la dirección y que use Streamable HTTP.");
  }
}
