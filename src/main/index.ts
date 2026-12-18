import "./env.js";
import { app, BrowserWindow, dialog, ipcMain, screen, shell, webContents } from "electron";
import { copyFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { files, homeDir } from "../core/paths.js";
import { ORIGIN, SCHEME, handleScheme, registerScheme } from "./protocol.js";
import { loadWindowState, saveWindowState } from "./window-state.js";
import { initTheme, windowBackground } from "./theme.js";
import { setSecretResolver } from "../core/secrets.js";
import { secretFile } from "./secrets.js";

// Core reads API keys through this (the --mcp child installs its own, over IPC).
setSecretResolver((name) => secretFile().get(name));

/**
 * Main process. One executable, three modes, chosen by argv:
 *   (none)                 the window
 *   --mcp                  a stdio MCP server with no window (src/main/mcp.ts)
 *   --run-search <person>  a job search started by a Windows task: the app without a window.
 *                          When the app is already open it takes the run over (second-instance).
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
} else {
  runWindow(mode === "search");
}

/** The person id after --run-search. */
function searchArg(args: string[]): number | null {
  const at = args.indexOf("--run-search");
  const id = at >= 0 ? Number(args[at + 1]) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

function runWindow(headless: boolean) {
  registerScheme();
  // A second start hands its arguments to the running app and exits: the window comes forward,
  // or a Windows task's search runs here.
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  let win: BrowserWindow | null = null;
  let quitting = false;

  function showWindow() {
    if (!win) createWindow();
    if (win!.isMinimized()) win!.restore();
    win!.show();
    win!.focus();
  }

  app.on("second-instance", (_e, args) => {
    const personId = searchArg(args);
    if (personId) {
      void import("./search-schedule.js").then((m) => m.startSearch(personId, "task").catch(() => {}));
      return;
    }
    showWindow();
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
            backgroundColor: windowBackground(),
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
      backgroundColor: windowBackground(),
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
    const rendererDir = path.join(here, "../renderer");
    // Before anything opens the database: a pending import, or the first-run offer.
    await (await import("./data.js")).prepareData({ interactive: !headless });
    handleScheme(rendererDir);
    if (!headless) createWindow();
    const events = await import("./app-events.js");
    events.started({
      showWindow,
      getWindow: () => win,
      broadcast: (topic, data) => {
        for (const c of webContents.getAllWebContents()) c.send("jt:topic", topic, data);
      },
    });
    const schedule = await import("./search-schedule.js");
    const { createTray, trayIconPath } = await import("./tray.js");
    createTray({
      iconPath: trayIconPath(rendererDir),
      showWindow,
      runNow: (personId) => void schedule.startSearch(personId, "manual").catch(() => {}),
      quit: () => {
        quitting = true;
        app.quit();
      },
    });
    schedule.startScheduler();
    const { startUpdater } = await import("./updater.js");
    const appEvents = await import("./app-events.js");
    const data = await import("./data.js");
    startUpdater({
      busy: () => schedule.activeRuns().length > 0,
      broadcast: (st) => appEvents.context()?.broadcast("update.state", st),
      backup: () => {
        try {
          data.backupNow();
        } catch (err) {
          console.error("Backup before update failed:", err);
        }
      },
    });
    if (headless) {
      const personId = searchArg(argv);
      if (personId) await schedule.startSearch(personId, "task").catch(() => {});
      // Quit when the run ends, unless a window was opened meanwhile.
      const check = setInterval(() => {
        if (schedule.activeRuns().length || win) return;
        clearInterval(check);
        app.quit();
      }, 2000);
    }
  });

  app.on("window-all-closed", () => {
    void import("./app-events.js").then((m) => {
      if (quitting) return app.quit();
      void import("./search-schedule.js").then((s) => {
        // Stay in the tray (setting), and always while a search is running.
        if (!m.keepsRunning() && !s.activeRuns().length) app.quit();
      });
    });
  });

  app.on("before-quit", () => {
    quitting = true;
  });
}
