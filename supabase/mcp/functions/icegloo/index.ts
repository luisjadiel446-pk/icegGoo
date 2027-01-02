import { type Bridge, handle } from "./server.ts";

// El puente vive en el proyecto IceGloo, donde están los datos; él valida el token.
const BRIDGE_URL = "https://uwqmmnlxapcxejtnnhzs.supabase.co/functions/v1/mcp-bridge";

const bridge: Bridge = async (token, tool, args) => {
  try {
    const response = await fetch(BRIDGE_URL, {
      method: "POST", signal: AbortSignal.timeout(tool === "terminal_poll" ? 75_000 : 30_000),
      headers: { "Content-Type": "application/json", "x-mcp-token": token },
      body: JSON.stringify({ tool, args }),
    });
    const body = await response.json();
    return { status: response.status, result: body.result, error: body.error };
  } catch {
    return { status: 502, error: "No se pudo contactar con IceGloo." };
  }
};

Deno.serve((req) => handle(req, bridge));
