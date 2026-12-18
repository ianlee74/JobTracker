import { json } from "./router.js";

/**
 * Desktop-only API routes (MCP connections, providers, searches, data folder). Each returns a
 * Response when it handles the request, or null to let router.ts carry on.
 */
export async function extraRoutes(req: Request, url: URL, _parts: string[]): Promise<Response | null> {
  const method = req.method;
  const body = async () => {
    const t = await req.text();
    return t ? JSON.parse(t) : {};
  };
  try {
    if (url.pathname === "/api/mcp/status" && method === "GET") {
      const m = await import("./mcp-connect.js");
      return json(200, await m.mcpStatus());
    }
    if (url.pathname === "/api/mcp/desktop-preview" && method === "GET") {
      const m = await import("./mcp-connect.js");
      return json(200, m.desktopPreview());
    }
    if (url.pathname === "/api/mcp/connect" && method === "POST") {
      const m = await import("./mcp-connect.js");
      const { client } = await body();
      if (client === "claude-desktop") return json(200, await m.connectDesktop());
      if (client === "claude-code") return json(200, await m.connectCode());
      return json(400, { error: 'client must be "claude-desktop" or "claude-code"' });
    }
  } catch (err) {
    return json(400, { error: err.message });
  }
  return null;
}
