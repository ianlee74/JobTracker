import { app } from "electron";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

/**
 * `JobTracker.exe --mcp`: the stdio MCP server. It runs as a full Electron process (no window)
 * so the AI tools can decrypt API keys with safeStorage, and quits when the client closes stdin.
 */
export async function runMcp() {
  await app.whenReady();
  const { createMcpServer } = await import("../core/mcp-tools.js");
  const transport = new StdioServerTransport();
  transport.onclose = () => app.quit();
  process.stdin.on("end", () => app.quit());
  await createMcpServer().connect(transport);
}
