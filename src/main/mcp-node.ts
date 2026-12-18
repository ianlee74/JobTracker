import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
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

const { createMcpServer } = await import("../core/mcp-tools.js");
const transport = new StdioServerTransport();
transport.onclose = () => process.exit(0);
process.stdin.on("end", () => process.exit(0));
// `--search-run <id>`: serve one automated search run (withheld tools, job cap).
const at = process.argv.indexOf("--search-run");
const searchRunId = at > 0 ? Number(process.argv[at + 1]) : undefined;
await createMcpServer(searchRunId ? { searchRunId } : {}).connect(transport);
