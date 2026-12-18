import { app, BrowserWindow, dialog, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { dataDir, files, homeDir } from "../core/paths.js";
import { backupDatabase, importDataFolder, looksLikeDataFolder } from "../core/import.js";
import { readConfig, writeConfig } from "../core/config.js";

/**
 * The data folder: the first-run import from the old web app, Settings → Data's import (done
 * at the next start, before the database opens), and backups.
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
  writeConfig({ lastImport: { ...r, at: new Date().toISOString() } });
  return r;
}

/** Before the database opens: a pending import, or the first-run offer. */
export async function prepareData(o: { interactive: boolean }) {
  if (fs.existsSync(marker())) {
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
    return;
  }
  // JOBTRACKER_NO_FIRST_RUN: automated runs (e2e) on an empty home skip the question.
  if (fs.existsSync(files.db()) || !o.interactive || process.env.JOBTRACKER_NO_FIRST_RUN) return;
  const choice = await dialog.showMessageBox({
    type: "question",
    title: "Welcome to JobTracker",
    message: "Do you have data from the earlier JobTracker?",
    detail: `Import its data folder (the one with jobtracker.db) to keep your jobs, companies, contacts and documents.${looksLikeDataFolder(OLD_DEFAULT) ? ` One was found at ${OLD_DEFAULT}.` : ""} You can also do this later in Settings → Data.`,
    buttons: ["Import a data folder…", "Start fresh"],
    defaultId: 0,
    cancelId: 1,
  });
  if (choice.response !== 0) return;
  const suggested = OLD_DEFAULT && looksLikeDataFolder(OLD_DEFAULT) ? OLD_DEFAULT : "";
  for (;;) {
    const picked = await dialog.showOpenDialog({ title: "Choose the old JobTracker data folder", properties: ["openDirectory"], ...(suggested ? { defaultPath: suggested } : {}) });
    if (picked.canceled || !picked.filePaths[0]) return;
    const from = picked.filePaths[0];
    if (!looksLikeDataFolder(from)) {
      const again = await dialog.showMessageBox({ type: "warning", message: "That folder has no jobtracker.db.", buttons: ["Choose another", "Start fresh"], defaultId: 0, cancelId: 1 });
      if (again.response !== 0) return;
      continue;
    }
    try {
      const r = runImport(from);
      await dialog.showMessageBox({ type: "info", message: "Imported", detail: `${r.jobs} jobs for ${r.people} people, ${r.filesCopied} files.` });
    } catch (err) {
      dialog.showErrorBox("Import failed", err.message);
    }
    return;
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

/** Settings → Data → Import: chosen now, done at the next start (the database must be closed). */
export async function scheduleImport(owner: BrowserWindow | null) {
  const picked = await dialog.showOpenDialog(owner ?? undefined!, { title: "Choose a JobTracker data folder to import", properties: ["openDirectory"] });
  if (picked.canceled || !picked.filePaths[0]) return { cancelled: true };
  const from = picked.filePaths[0];
  if (!looksLikeDataFolder(from)) throw new Error("That folder has no jobtracker.db.");
  if (path.resolve(from).toLowerCase() === path.resolve(dataDir()).toLowerCase()) throw new Error("That is JobTracker's own data folder.");
  const ok = await dialog.showMessageBox(owner ?? undefined!, {
    type: "warning",
    message: "Replace JobTracker's data with this folder?",
    detail: `${from}\n\nThe current database is kept in data\\backups. JobTracker restarts to import.`,
    buttons: ["Import and restart", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (ok.response !== 0) return { cancelled: true };
  fs.writeFileSync(marker(), JSON.stringify({ from }));
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 300);
  return { restarting: true };
}
