import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { PrivateCopyError } from "../core/private-copy.js";
import { setPageReader } from "../core/page-reader.js";
import { setPdfPrinter } from "../core/pdf-print.js";
import { setSecretResolver } from "../core/secrets.js";

/**
 * The MCP server proper, run in plain-Node mode by `JobTracker.exe --mcp` (mcp.ts). stdout
 * carries MCP frames only, so anything else goes to stderr. API keys, printed PDFs and pages read in a
 * browser window come from the Electron parent over the IPC channel.
 */
console.log = console.error;
console.info = console.error;
console.warn = console.error;

let nextId = 1;
const waiting = new Map<number, (reply: any) => void>();
process.on("message", (m: any) => {
  if (m?.type === "secret" || m?.type === "pdf" || m?.type === "page") {
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  }
});
function ask(message: { type: string; [key: string]: unknown }): Promise<any> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    process.send!({ ...message, id });
  });
}
setSecretResolver(async (name) => (process.send ? ((await ask({ type: "secret", name })).value ?? undefined) : undefined));
setPdfPrinter(async (job) => {
  if (!process.send) throw new Error("PDF files can only be made from the JobTracker app.");
  const { pdf, error } = await ask({ type: "pdf", job });
  if (error) throw new Error(`The PDF could not be made: ${error}`);
  return Buffer.from(pdf, "base64");
});
setPageReader(async (request) => {
  if (!process.send) throw new Error("Pages can only be opened in a browser from the JobTracker app.");
  const { page, error } = await ask({ type: "page", request });
  if (error) throw new Error(error);
  return page;
});

const transport = new StdioServerTransport();
transport.onclose = () => process.exit(0);
process.stdin.on("end", () => process.exit(0));
// `--search-run <id>`: serve one automated search run (withheld tools, job cap).
// `--assistant`: serve the app's own assistant (assistant.ts).
const at = process.argv.indexOf("--search-run");
const searchRunId = at > 0 ? Number(process.argv[at + 1]) : undefined;
try {
  const { createMcpServer } = await import("../core/mcp-tools.js");
  await createMcpServer(searchRunId ? { searchRunId } : { assistant: process.argv.includes("--assistant") }).connect(transport);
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
