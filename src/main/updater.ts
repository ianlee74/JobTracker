import { app } from "electron";
import electronUpdater from "electron-updater";

/**
 * Updates from GitHub Releases (electron-updater), as in Night Shift but smaller: the installed
 * app checks 5 seconds after it starts and every hour and downloads in the background. When an
 * update is ready the title bar shows Update; it installs then, or when the app quits. It never
 * installs while a search is running: it waits for the search to finish. Before installing, the
 * database is backed up. Development builds never update.
 */
export type UpdateState =
  | { status: "idle" | "checking" | "none" | "unsupported" }
  | { status: "downloading"; version: string; percent: number }
  | { status: "ready"; version: string; waitingForSearch?: boolean }
  | { status: "error"; message: string };

let state: UpdateState = { status: app.isPackaged ? "idle" : "unsupported" };
let deps: { busy: () => boolean; broadcast: (s: UpdateState) => void; backup: () => void } | null = null;
let installWhenIdle = false;

function set(s: UpdateState) {
  state = s;
  deps?.broadcast(s);
}

export const updateState = () => state;

export function startUpdater(o: NonNullable<typeof deps>) {
  deps = o;
  if (!app.isPackaged) return;
  const { autoUpdater } = electronUpdater;
  autoUpdater.logger = null;
  autoUpdater.autoDownload = true;
  // Must be on when the download finishes, or electron-updater never adds its quit handler;
  // before-quit turns it off when a search is running.
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => state.status !== "ready" && set({ status: "checking" }));
  autoUpdater.on("update-not-available", () => state.status !== "ready" && set({ status: "none" }));
  autoUpdater.on("download-progress", (p) => set({ status: "downloading", version: (state as any).version ?? "", percent: Math.round(p.percent) }));
  autoUpdater.on("update-available", (info) => set({ status: "downloading", version: info.version, percent: 0 }));
  autoUpdater.on("update-downloaded", (info) => set({ status: "ready", version: info.version }));
  autoUpdater.on("error", (err) => {
    if (state.status === "ready") return;
    // The Mac app is added to each release up to a day after it is published (release-mac.yml),
    // so until then the latest release has no latest-mac.yml: that's no update yet, not an error.
    if (process.platform === "darwin" && (err as any)?.code === "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND") return set({ status: "none" });
    set({ status: "error", message: String(err?.message ?? err).split("\n")[0]! });
  });
  const check = () => autoUpdater.checkForUpdates().catch(() => {});
  setTimeout(check, 5_000).unref?.();
  setInterval(check, 3600_000).unref?.();
  // Install a requested update once the running search ends.
  setInterval(() => {
    if (installWhenIdle && state.status === "ready" && !o.busy()) installNow();
  }, 15_000).unref?.();
  app.on("before-quit", () => {
    if (state.status !== "ready") return;
    if (o.busy()) autoUpdater.autoInstallOnAppQuit = false;
    else o.backup();
  });
}

export function checkNow() {
  if (!app.isPackaged) return state;
  void electronUpdater.autoUpdater.checkForUpdates().catch(() => {});
  return state;
}

/** Title bar → Update: restart into the new version now, or as soon as the running search ends. */
export function installNow() {
  if (state.status !== "ready" || !deps) return state;
  if (deps.busy()) {
    installWhenIdle = true;
    set({ ...state, waitingForSearch: true });
    return state;
  }
  deps.backup();
  setImmediate(() => electronUpdater.autoUpdater.quitAndInstall(true, true));
  return state;
}
