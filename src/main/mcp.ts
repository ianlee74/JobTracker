import { app } from "electron";
import { spawn } from "node:child_process";
import path from "node:path";
import { files } from "../core/paths.js";
import { readPage } from "./page-reader.js";
import { printToPdf } from "./print-pdf.js";
import { SecretFile } from "./secrets.js";

/**
 * `JobTracker.exe --mcp`. Electron's main process can't read stdin on Windows, so the MCP server
 * itself runs in a copy of this executable in plain-Node mode (ELECTRON_RUN_AS_NODE) that
 * inherits the client's stdio pipes. This parent stays alive only to do what needs Electron for
 * it (decrypt API keys with safeStorage, print PDFs, read pages in a browser window), and exits with it.
 */
export async function runMcp(argv: string[]) {
  await app.whenReady();
  // Closing the hidden window a PDF is printed from or a page is read in must not end the server.
  app.on("window-all-closed", () => {});
  const secrets = new SecretFile(files.secrets());
  const child = spawn(process.execPath, [path.join(app.getAppPath(), "out", "main", "mcp-node.js"), ...argv.filter((a) => a !== "--mcp" && a !== app.getAppPath())], {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    windowsHide: true,
  });
  child.on("message", async (m: any) => {
    if (m?.type === "secret") child.send({ type: "secret", id: m.id, value: (await secrets.get(m.name)) ?? null });
    if (m?.type === "pdf") {
      const reply = await printToPdf(m.job).then((pdf) => ({ pdf: pdf.toString("base64") }), (err) => ({ error: String(err?.message ?? err) }));
      child.send({ type: "pdf", id: m.id, ...reply });
    }
    if (m?.type === "page") {
      const reply = await readPage(m.request).then((page) => ({ page }), (err) => ({ error: String(err?.message ?? err) }));
      child.send({ type: "page", id: m.id, ...reply });
    }
  });
  child.on("exit", (code) => app.exit(code ?? 0));
  child.on("error", (err) => {
    console.error(err);
    app.exit(1);
  });
}
