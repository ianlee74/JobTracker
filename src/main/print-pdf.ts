import { BrowserWindow, app, session } from "electron";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PrintJob } from "../core/pdf-print.js";

/**
 * Prints a generated document's page to a PDF in a hidden window. The page holds text an AI model
 * wrote, so it gets no scripts, no network and no files beyond itself.
 */
export async function printToPdf({ html, header, footer }: PrintJob): Promise<Buffer> {
  await app.whenReady();
  const dir = await mkdtemp(path.join(app.getPath("temp"), "jobtracker-print-"));
  const file = path.join(dir, "document.html");
  const own = pathToFileURL(file).href;
  const ses = session.fromPartition("print-pdf");
  ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith("data:") && !/\/jobtracker-print-[^/]+\/document\.html$/.test(d.url) }));
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    await writeFile(file, html, "utf8");
    await win.loadURL(own);
    const running = !!(header || footer);
    return await win.webContents.printToPDF({
      preferCSSPageSize: true,
      printBackground: true,
      generateTaggedPDF: true,
      ...(running ? { displayHeaderFooter: true, headerTemplate: header || "<span></span>", footerTemplate: footer || "<span></span>" } : {}),
    });
  } finally {
    win.destroy();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
