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
    if (url.pathname === "/api/ai/status" && method === "GET") {
      const { aiStatus } = await import("../providers/index.js");
      return json(200, await aiStatus(url.searchParams.get("fresh") === "1"));
    }
    if (url.pathname === "/api/ai/providers" && method === "PUT") {
      const { writeConfig } = await import("../core/config.js");
      const { aiStatus } = await import("../providers/index.js");
      writeConfig({ providers: (await body()).providers });
      return json(200, await aiStatus());
    }
    if (url.pathname === "/api/ai/key" && method === "PUT") {
      const { provider, key } = await body();
      if (provider !== "anthropic" && provider !== "openai") return json(400, { error: "provider must be anthropic or openai" });
      const { secretFile } = await import("./secrets.js");
      const { aiStatus, forgetStatus } = await import("../providers/index.js");
      await secretFile().set(provider, String(key ?? "").trim());
      forgetStatus(provider);
      return json(200, await aiStatus());
    }
    if (url.pathname === "/api/ai/models" && method === "GET") {
      const { PROVIDERS } = await import("../providers/index.js");
      const p = PROVIDERS[url.searchParams.get("provider") as keyof typeof PROVIDERS];
      if (!p) return json(400, { error: "unknown provider" });
      return json(200, { models: await p.models(), defaultModel: p.defaultModel });
    }
  } catch (err) {
    return json(400, { error: err.message });
  }
  return null;
}
