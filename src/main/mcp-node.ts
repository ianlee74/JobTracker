import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PrivateCopyError } from "../core/private-copy.js";
import { setSecretResolver } from "../core/secrets.js";

/**
 * The MCP server proper, run in plain-Node mode by `JobTracker.exe --mcp` (mcp.ts). stdout
 * carries MCP frames only, so anything else goes to stderr. API keys come from the Electron
 * parent over the IPC channel.
 */
console.log = console.error;
console.info = console.error;
console.warn = console.error;

let nextId = 1;
const waiting = new Map<number, (v: string | undefined) => void>();
process.on("message", (m: any) => {
  if (m?.type === "secret") {
    waiting.get(m.id)?.(m.value ?? undefined);
    waiting.delete(m.id);
  }
});
setSecretResolver((name) => {
  if (!process.send) return Promise.resolve(undefined);
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    process.send!({ type: "secret", id, name });
  });
});

const transport = new StdioServerTransport();
transport.onclose = () => process.exit(0);
process.stdin.on("end", () => process.exit(0));
// `--search-run <id>`: serve one automated search run (withheld tools, job cap).
const at = process.argv.indexOf("--search-run");
const searchRunId = at > 0 ? Number(process.argv[at + 1]) : undefined;
try {
  const { createMcpServer } = await import("../core/mcp-tools.js");
  await createMcpServer(searchRunId ? { searchRunId } : {}).connect(transport);
} catch (err) {
  if (!(err instanceof PrivateCopyError)) throw err;
  // Exiting would show the client only "connection closed", so serve the explanation instead.
  const server = new McpServer({ name: "jobtracker", version: "1.0.0" }, { instructions: err.message });
  server.registerTool(
    "jobtracker_unavailable",
    { title: "Why JobTracker is unavailable", description: `JobTracker's other tools are missing because of a problem the person must fix. Tell them: ${err.message}`, inputSchema: {} },
    async () => ({ isError: true, content: [{ type: "text" as const, text: err.message }] }),
  );
  await server.connect(transport);
}
