import "./env.js";
import { app, BrowserWindow, dialog, ipcMain, screen, shell, webContents } from "electron";
import { copyFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { files, homeDir } from "../core/paths.js";
import { ORIGIN, SCHEME, handleScheme, registerScheme } from "./protocol.js";
import { loadWindowState, saveWindowState } from "./window-state.js";
import { setSecretResolver } from "../core/secrets.js";
import { secretFile } from "./secrets.js";

// Core reads API keys through this (the --mcp child installs its own, over IPC).
setSecretResolver((name) => secretFile().get(name));

/**
 * Main process. One executable, three modes, chosen by argv:
 *   (none)                 the window
 *   --mcp                  a stdio MCP server with no window (src/main/mcp.ts)
 *   --run-search <person>  a headless job search (src/main/headless-search.ts)
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const dev = !app.isPackaged;
const argv = process.argv.slice(1);
const mode = argv.includes("--mcp") ? "mcp" : argv.includes("--run-search") ? "search" : "window";

fs.mkdirSync(homeDir(), { recursive: true });
// A JOBTRACKER_HOME (tests, side-by-side setups) gets its own Electron profile and instance lock.
if (process.env.JOBTRACKER_HOME) app.setPath("userData", path.join(homeDir(), "electron"));

if (mode === "mcp") {
  // stdout carries MCP frames only.
  console.log = console.error;
  console.info = console.error;
  app.dock?.hide();
  void import("./mcp.js").then((m) => m.runMcp(argv));
} else if (mode === "search") {
  void import("./headless-search.js").then((m) => m.runHeadlessSearch(argv));
} else {
  runWindow();
}

function runWindow() {
  registerScheme();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  let win: BrowserWindow | null = null;

  app.on("second-instance", (_e, args) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    void import("./app-events.js").then((m) => m.secondInstance(args));
  });

  /** Opens what a link points at: the web in the browser, local files with their own app. */
  async function openLink(raw: string, owner: BrowserWindow | null): Promise<"handled" | "allow-app-window" | "deny"> {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      return "deny";
    }
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      void shell.openExternal(url.href);
      return "handled";
    }
    if (url.protocol === "file:") return "deny";
    if (url.protocol !== `${SCHEME}:` && !(dev && url.origin === new URL(process.env.ELECTRON_RENDERER_URL || "http://x").origin)) return "deny";
    const { resolveDocument, resolveLocalFile } = await import("./router.js");
    if (url.pathname === "/api/local-file") {
      const r = resolveLocalFile(url.searchParams.get("url") || "");
      if ("file" in r) void shell.openPath(r.file);
      else dialog.showErrorBox("Can't open the posting", r.error);
      return "handled";
    }
    if (url.pathname === "/api/document") {
      const r = resolveDocument(url.searchParams);
      if ("error" in r) {
        dialog.showErrorBox("Can't open the document", r.error);
        return "handled";
      }
      if (url.searchParams.get("download")) {
        const target = await dialog.showSaveDialog(owner ?? undefined!, { defaultPath: path.join(app.getPath("downloads"), r.name) });
        if (!target.canceled && target.filePath) await copyFile(r.file, target.filePath);
      } else {
        const err = await shell.openPath(r.file);
        if (err) dialog.showErrorBox("Can't open the document", err);
      }
      return "handled";
    }
    // Other app pages (the email preview, a job's edit page) open in a window of their own.
    return "allow-app-window";
  }

  function wireContents(w: BrowserWindow) {
    w.webContents.setWindowOpenHandler(({ url }) => {
      const appPage = url.startsWith(ORIGIN) && !url.startsWith(`${ORIGIN}/api/document`) && !url.startsWith(`${ORIGIN}/api/local-file`);
      if (appPage) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 1100,
            height: 800,
            autoHideMenuBar: true,
            // App pages draw their own title bar; the email preview is a plain page and keeps the frame.
            ...(url.includes("editJob=") ? { titleBarStyle: "hidden" as const } : {}),
            backgroundColor: "#101d32",
            webPreferences: { preload: path.join(here, "../preload/index.cjs"), sandbox: true, contextIsolation: true },
          },
        };
      }
      void openLink(url, w);
      return { action: "deny" };
    });
    w.webContents.on("will-navigate", (e, url) => {
      const u = new URL(url);
      const sameApp = u.origin === ORIGIN || (dev && u.origin === new URL(process.env.ELECTRON_RENDERER_URL || "http://x").origin);
      if (sameApp && !u.pathname.startsWith("/api/")) return;
      e.preventDefault();
      void openLink(url, w);
    });
  }

  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (e) => e.preventDefault());
    contents.on("did-create-window", (child) => wireContents(child));
  });

  function createWindow() {
    const state = loadWindowState(files.windowState(), screen.getAllDisplays().map((d) => d.workArea));
    win = new BrowserWindow({
      ...state,
      minWidth: 900,
      minHeight: 600,
      show: false,
      title: "JobTracker",
      // No Windows frame: the page draws its own title bar (logo, name, and the minimize,
      // maximize and close buttons). "hidden" keeps the resize edges, snapping and shadow.
      titleBarStyle: "hidden",
      ...(dev ? { icon: path.join(app.getAppPath(), "build", "icon.png") } : {}),
      backgroundColor: "#101d32",
      webPreferences: {
        preload: path.join(here, "../preload/index.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    const w = win;
    w.once("ready-to-show", () => {
      if (state.maximized) w.maximize();
      if (!argv.includes("--hidden")) w.show();
    });
    const sendState = () => w.webContents.send("jt:topic", "window.state", windowState(w));
    for (const ev of ["maximize", "unmaximize", "enter-full-screen", "leave-full-screen"] as const) w.on(ev as "maximize", sendState);
    w.on("close", (e) => {
      saveWindowState(files.windowState(), { ...w.getNormalBounds(), maximized: w.isMaximized() });
      void import("./app-events.js").then((m) => m.windowClosing(e, w));
    });
    w.on("closed", () => {
      win = null;
    });
    wireContents(w);
    if (dev && process.env.ELECTRON_RENDERER_URL) void w.loadURL(process.env.ELECTRON_RENDERER_URL);
    else void w.loadURL(`${ORIGIN}/index.html`);
    return w;
  }

  function windowState(w: BrowserWindow) {
    return { maximized: w.isMaximized(), fullScreen: w.isFullScreen() };
  }

  ipcMain.handle("jt:window", (e, op: string) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (!w) return null;
    if (op === "minimize") w.minimize();
    else if (op === "maximize") (w.isMaximized() ? w.unmaximize() : w.maximize());
    else if (op === "close") w.close();
    return windowState(w);
  });

  ipcMain.handle("jt:call", async (_e, cmd: string, args: unknown) => {
    const { desktopCall } = await import("./desktop.js");
    return desktopCall(cmd, args, win);
  });

  app.whenReady().then(async () => {
    handleScheme(path.join(here, "../renderer"));
    createWindow();
    const events = await import("./app-events.js");
    events.started({
      showWindow: () => {
        if (!win) createWindow();
        win?.show();
        win?.focus();
      },
      getWindow: () => win,
      broadcast: (topic, data) => {
        for (const c of webContents.getAllWebContents()) c.send("jt:topic", topic, data);
      },
    });
  });

  app.on("window-all-closed", () => {
    void import("./app-events.js").then((m) => {
      if (!m.keepsRunning()) app.quit();
    });
  });
}
