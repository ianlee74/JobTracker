import { app } from "electron";
import { spawn } from "node:child_process";
import path from "node:path";
import { files } from "../core/paths.js";
import { SecretFile } from "./secrets.js";

/**
 * `JobTracker.exe --mcp`. Electron's main process can't read stdin on Windows, so the MCP server
 * itself runs in a copy of this executable in plain-Node mode (ELECTRON_RUN_AS_NODE) that
 * inherits the client's stdio pipes. This parent stays alive only to decrypt API keys with
 * safeStorage for it, and exits with it.
 */
export async function runMcp(argv: string[]) {
  await app.whenReady();
  const secrets = new SecretFile(files.secrets());
  const child = spawn(process.execPath, [path.join(app.getAppPath(), "out", "main", "mcp-node.js"), ...argv.filter((a) => a !== "--mcp" && a !== app.getAppPath())], {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
  });
  child.on("message", async (m: any) => {
    if (m?.type === "secret") child.send({ type: "secret", id: m.id, value: (await secrets.get(m.name)) ?? null });
  });
  child.on("exit", (code) => app.exit(code ?? 0));
  child.on("error", (err) => {
    console.error(err);
    app.exit(1);
  });
}
