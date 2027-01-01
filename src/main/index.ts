import "./env.js";
import { app, BrowserWindow, dialog, ipcMain, screen, session, shell, webContents } from "electron";
import { copyFile } from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { files, homeDir } from "../core/paths.js";
import { prepareHome } from "../core/private-copy.js";
import { ORIGIN, SCHEME, handleScheme, registerScheme } from "./protocol.js";
import { loadWindowState, saveWindowState } from "./window-state.js";
import { initTheme, windowBackground } from "./theme.js";
import { isAllowedNavigation, isAppWindowUrl } from "./window-rules.js";
import { setSecretResolver } from "../core/secrets.js";
import { setPdfPrinter } from "../core/pdf-print.js";
import { printToPdf } from "./print-pdf.js";
import { setPageReader } from "../core/page-reader.js";
import { readPage } from "./page-reader.js";
import { secretFile } from "./secrets.js";
import { handoffData, handoffPersonId, searchArg } from "./search-handoff.js";

// Core reads API keys through this (the --mcp child installs its own, over IPC).
setSecretResolver((name) => secretFile().get(name));
setPdfPrinter(printToPdf);
setPageReader(readPage);

/**
 * Main process. One executable, three modes, chosen by argv:
 *   (none)                 the window
 *   --mcp                  a stdio MCP server with no window (src/main/mcp.ts)
 *   --run-search <person>  a job search started by a scheduled task (Windows task or macOS
 *                          launch agent): the app without a window.
 *                          When the app is already open it takes the run over (second-instance).
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const dev = !app.isPackaged;
const argv = process.argv.slice(1);
const mode = argv.includes("--mcp") ? "mcp" : argv.includes("--run-search") ? "search" : "window";

// The --mcp child reports a private-copy problem to its client itself (mcp-node.ts).
let homeProblem = "";
try {
  prepareHome();
} catch (err) {
  homeProblem = err.message;
}
// A JOBTRACKER_HOME (tests, side-by-side setups) gets its own Electron profile and instance lock.
// The app's own MCP server is given the profile of the app that started it, or it couldn't decrypt secrets.json.
if (mode === "mcp" && process.env.JOBTRACKER_PROFILE) app.setPath("userData", process.env.JOBTRACKER_PROFILE);
else if (process.env.JOBTRACKER_HOME) app.setPath("userData", path.join(homeDir(), "electron"));
if (mode !== "mcp") process.env.JOBTRACKER_PROFILE = app.getPath("userData");

if (mode === "mcp") {
  // stdout carries MCP frames only.
  console.log = console.error;
  console.info = console.error;
  app.dock?.hide();
  void import("./mcp.js").then((m) => m.runMcp(argv));
} else if (homeProblem) {
  console.error(homeProblem);
  if (mode === "window") dialog.showErrorBox("JobTracker can't open its data", homeProblem);
  app.exit(1);
} else {
  runWindow(mode === "search");
}

function runWindow(headless: boolean) {
  registerScheme();
  // A second start hands its arguments to the running app and exits: the window comes forward,
  // or a scheduled task's search runs here. The person id goes as additionalData, because the
  // argv the running app gets has been reordered by Chromium (search-handoff.ts).
  if (!app.requestSingleInstanceLock(handoffData(argv))) {
    app.quit();
    return;
  }

  let win: BrowserWindow | null = null;
  let quitting = false;
  let started = false;
  /** Windows whose close, quit or reload waits for the person, over unsaved settings. */
  const heldBack = new WeakMap<BrowserWindow, { why: "close" | "quit" | "reload"; leaving: boolean }>();
  // A headless search on macOS stays out of the Dock until a window opens.
  if (headless) app.dock?.hide();

  function showWindow() {
    void app.dock?.show();
    if (!win) createWindow();
    if (win!.isMinimized()) win!.restore();
    win!.show();
    win!.focus();
  }

  app.on("second-instance", (_e, args, _cwd, data) => {
    const personId = handoffPersonId(data, args);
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

  /** The origins that serve the app: jobtracker://app, plus Vite's in dev. */
  const appOrigins = [ORIGIN, ...(dev && process.env.ELECTRON_RENDERER_URL ? [process.env.ELECTRON_RENDERER_URL] : [])];

  /**
   * The rules every app window gets (the main window and the child windows it opens). homeUrl
   * is what that window was opened with; it is reloaded after a crash or a failed load, so a
   * window can't be left blank.
   */
  function wireContents(w: BrowserWindow, homeUrl: string) {
    w.webContents.setWindowOpenHandler(({ url }) => {
      // Only the known app pages open as app windows; everything else goes through openLink
      // (the browser, a document's own app) or nowhere.
      if (isAppWindowUrl(url, appOrigins)) {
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
    // In place, a window only loads the app's document, or reloads the page it was opened on
    // (the email preview's first load is a navigation too). Any other app path would get
    // index.html from the SPA fallback at a deep URL and could stay blank.
    w.webContents.on("will-navigate", (e, url) => {
      if (isAllowedNavigation(url, homeUrl, appOrigins)) return;
      e.preventDefault();
      void openLink(url, w);
    });

    // A crashed or failed page reloads; more than 3 times a minute gives up with a message.
    let reloads: number[] = [];
    const recover = (why: string) => {
      if (quitting || w.isDestroyed()) return;
      const now = Date.now();
      reloads = reloads.filter((t) => now - t < 60_000);
      if (reloads.length >= 3) {
        dialog.showErrorBox("JobTracker stopped responding", `The window kept failing (${why}). Close it and open JobTracker again.`);
        return;
      }
      reloads.push(now);
      console.error(`Reloading the window: ${why}`);
      void w.loadURL(homeUrl);
    };
    w.webContents.on("render-process-gone", (_e, details) => {
      if (details.reason !== "clean-exit") recover(`renderer ${details.reason}`);
    });
    w.webContents.on("did-fail-load", (_e, errorCode, errorDescription, _url, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) recover(`load failed: ${errorDescription} (${errorCode})`);
    });

    // A page's beforeunload (Settings with unsaved edits) cancels a close or a reload silently.
    // Settings then asks in the page, and Leave comes back as the "leave" window call.
    w.webContents.on("will-prevent-unload", (e) => {
      if (heldBack.get(w)?.leaving) return e.preventDefault(); // lets the unload go ahead
      heldBack.set(w, { why: quitting ? "quit" : closing ? "close" : "reload", leaving: false });
      closing = false;
      quitting = false; // the quit was cancelled; Leave starts it again
      if (w.isMinimized()) w.restore();
      w.show();
      w.webContents.send("jt:topic", "window.unsaved");
    });
    let closing = false; // "close" comes before the page's beforeunload
    w.on("close", () => {
      closing = true;
    });
    w.webContents.on("did-finish-load", () => heldBack.delete(w));

    // F11 toggles full screen even when the page is broken. preventDefault stops the default
    // menu's own F11 accelerator, so one press toggles exactly once.
    w.webContents.on("before-input-event", (e, input) => {
      if (input.type === "keyDown" && input.key === "F11" && !input.isAutoRepeat && !input.control && !input.alt && !input.shift && !input.meta) {
        e.preventDefault();
        w.setFullScreen(!w.isFullScreen());
      }
    });
  }

  app.on("web-contents-created", (_e, contents) => {
    contents.on("will-attach-webview", (e) => e.preventDefault());
    contents.on("did-create-window", (child, details) => wireContents(child, details.url));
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
    const home = dev && process.env.ELECTRON_RENDERER_URL ? process.env.ELECTRON_RENDERER_URL : `${ORIGIN}/index.html`;
    wireContents(w, home);
    void w.loadURL(home);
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
    else if (op === "fullscreen") {
      // setFullScreen is asynchronous on some platforms, so report the state asked for; the
      // enter/leave-full-screen broadcast confirms it.
      const next = !w.isFullScreen();
      w.setFullScreen(next);
      return { maximized: w.isMaximized(), fullScreen: next };
    } else if (op === "close") w.close();
    else if (op === "leave") {
      const why = heldBack.get(w)?.why ?? "close";
      heldBack.set(w, { why, leaving: true });
      if (why === "quit") app.quit();
      else if (why === "reload") w.webContents.reload();
      else w.close();
      return null;
    }
    return windowState(w);
  });

  ipcMain.handle("jt:call", async (_e, cmd: string, args: unknown) => {
    const { desktopCall } = await import("./desktop.js");
    return desktopCall(cmd, args, win);
  });

  app.whenReady().then(async () => {
    const rendererDir = path.join(here, "../renderer");
    if (process.platform === "darwin") {
      // An app run from the disk image or Downloads can't update, and its scheduled searches and
      // MCP registrations would point at a temporary copy: offer to move it to Applications.
      // Not for a JOBTRACKER_HOME (tests, side-by-side setups).
      if (!dev && !headless && !process.env.JOBTRACKER_HOME && !app.isInApplicationsFolder()) {
        const { response } = await dialog.showMessageBox({
          type: "question",
          buttons: ["Move to Applications", "Not now"],
          defaultId: 0,
          message: "Move JobTracker to your Applications folder?",
          detail: "JobTracker can only install updates and run scheduled searches from the Applications folder.",
        });
        if (response === 0) {
          try {
            if (app.moveToApplicationsFolder()) return;
          } catch (err) {
            dialog.showErrorBox("Couldn't move JobTracker", String((err as Error)?.message ?? err));
          }
        }
      }
      // Started from Finder or launchd, the app has a bare PATH: pick up the login shell's, so the
      // claude and codex programs are found.
      void import("../providers/programs.js").then((m) => m.userPath()).catch(() => {});
    }
    // Before anything opens the database: a pending import.
    (await import("./data.js")).prepareData();
    handleScheme(rendererDir);
    if (!headless) createWindow();
    started = true;
    const events = await import("./app-events.js");
    events.started({
      showWindow,
      getWindow: () => win,
      broadcast: (topic, data) => {
        // Only the app's own pages: a web page being read (page-reader.ts) has its own session.
        for (const c of webContents.getAllWebContents()) if (c.session === session.defaultSession) c.send("jt:topic", topic, data);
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
    (await import("./mail-monitor.js")).startMailMonitor();
    const { startUpdater } = await import("./updater.js");
    const appEvents = await import("./app-events.js");
    const data = await import("./data.js");
    const assistant = await import("./assistant.js");
    const account = await import("./claude-account.js");
    const signIn = account.startSignInChecks();
    app.on("browser-window-focus", () => {
      assistant.windowFocused();
      signIn.windowFocused();
    });
    app.on("will-quit", () => {
      account.cancelSignIn();
      assistant.closeAllAssistants();
    });
    startUpdater({
      waitingFor: () => (schedule.activeRuns().length > 0 ? "search" : assistant.assistantBusy() ? "assistant" : null),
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

  // macOS: clicking the Dock icon with no window open brings one back.
  app.on("activate", () => {
    // Not at launch (ready opens the window), and not for a headless search the Dock hides.
    if (started && !win && !(headless && !app.dock?.isVisible())) showWindow();
  });

  app.on("window-all-closed", () => {
    void import("./app-events.js").then((m) => {
      if (quitting) return app.quit();
      void Promise.all([import("./search-schedule.js"), import("./assistant.js")]).then(([s, a]) => {
        // Stay in the tray (setting), and always while a search or the assistant is working.
        if (!m.keepsRunning() && !s.activeRuns().length && !a.assistantBusy()) app.quit();
      });
    });
  });

  app.on("before-quit", () => {
    quitting = true;
  });
}
