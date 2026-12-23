import { app, BrowserWindow, dialog, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { dataDir, files, homeDir } from "../core/paths.js";
import { backupDatabase, importDataFolder, looksLikeDataFolder } from "../core/import.js";
import { readConfig, writeConfig } from "../core/config.js";

/**
 * The data folder: imports chosen in the setup wizard or Settings → Data (done at the next
 * start, before the database opens), and backups.
 */
// Where the web version kept its data when run from its repo.
const OLD_DEFAULT = "C:\\Code\\JobTracker\\data";
const marker = () => path.join(homeDir(), "import-pending.json");
const backupsDir = () => path.join(dataDir(), "backups");

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function runImport(from: string) {
  const r = importDataFolder(from, dataDir());
  // Imported data needs no setup wizard.
  writeConfig({ lastImport: { ...r, at: new Date().toISOString() }, setup: { status: "done", step: 0 } });
  return r;
}

/** Before the database opens: a pending import. */
export function prepareData() {
  if (!fs.existsSync(marker())) return;
  const { from } = JSON.parse(fs.readFileSync(marker(), "utf8"));
  fs.rmSync(marker(), { force: true });
  try {
    if (fs.existsSync(files.db())) {
      // Keep the database being replaced, with its WAL, as a backup.
      fs.mkdirSync(backupsDir(), { recursive: true });
      const base = path.join(backupsDir(), `before-import-${stamp()}.db`);
      for (const ext of ["", "-wal", "-shm"]) if (fs.existsSync(files.db() + ext)) fs.renameSync(files.db() + ext, base + ext);
    }
    runImport(from);
  } catch (err) {
    dialog.showErrorBox("Import failed", `${err.message}\n\nJobTracker kept its current data where it could.`);
  }
}

function dirSize(dir: string): number {
  let n = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
  } catch {}
  return n;
}

export function dataInfo() {
  let backups: string[] = [];
  try {
    backups = fs.readdirSync(backupsDir()).filter((f) => f.endsWith(".db")).sort().reverse();
  } catch {}
  return { home: homeDir(), dataDir: dataDir(), bytes: dirSize(dataDir()), backups: backups.slice(0, 5), backupCount: backups.length, lastImport: readConfig().lastImport ?? null };
}

export function openDataFolder() {
  return shell.openPath(dataDir());
}

export function backupNow() {
  return backupDatabase(files.db(), backupsDir());
}

/** Import (the setup wizard, Settings → Data): chosen now, done at the next start (the database must be closed). */
export async function scheduleImport(owner: BrowserWindow | null) {
  const suggested = looksLikeDataFolder(OLD_DEFAULT) ? { defaultPath: OLD_DEFAULT } : {};
  const picked = await dialog.showOpenDialog(owner ?? undefined!, { title: "Choose a JobTracker data folder to import", properties: ["openDirectory"], ...suggested });
  if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
  const from = picked.filePaths[0];
  if (!looksLikeDataFolder(from)) throw new Error("That folder has no jobtracker.db.");
  if (path.resolve(from).toLowerCase() === path.resolve(dataDir()).toLowerCase()) throw new Error("That is JobTracker's own data folder.");
  // A pristine database (the first-run wizard) has nothing to replace, so it doesn't ask.
  const { isPristine } = await import("../core/setup.js");
  if (!isPristine()) {
    const ok = await dialog.showMessageBox(owner ?? undefined!, {
      type: "warning",
      message: "Replace JobTracker's data with this folder?",
      detail: `${from}\n\nThe current database is kept in data\\backups. JobTracker restarts to import.`,
      buttons: ["Import and restart", "Cancel"],
      defaultId: 0,
      cancelId: 1,
    });
    if (ok.response !== 0) return { cancelled: true };
  }
  fs.writeFileSync(marker(), JSON.stringify({ from }));
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 300);
  return { restarting: true };
}
