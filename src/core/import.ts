import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Importing a data folder from the old web app (or another JobTracker): a consistent copy of
 * its database (VACUUM INTO, safe while the old server has it open), its postings, logo cache
 * and files, and paths that pointed into the old folder rewritten to the new one. Runs before
 * core/db opens the database, so it imports nothing from core.
 */

const SKIP = new Set(["jobtracker.db", "jobtracker.db-wal", "jobtracker.db-shm", "debug", "search-runs", "backups"]);

export function looksLikeDataFolder(dir: string): boolean {
  return fs.existsSync(path.join(dir, "jobtracker.db"));
}

/** Every spelling of a folder that may appear in the database: back or forward slashes, file:/// URLs. */
export function folderPrefixes(dir: string): { from: string; to: (rest: string, target: string) => string }[] {
  const abs = path.resolve(dir).replace(/[\\/]+$/, "");
  const fwd = abs.replace(/\\/g, "/");
  const url = pathToFileURL(abs).href; // file:///C:/Code/...
  return [
    { from: url + "/", to: (rest, target) => pathToFileURL(path.join(target, decodeURIComponent(rest))).href },
    { from: abs + "\\", to: (rest, target) => path.join(target, rest) },
    { from: fwd + "/", to: (rest, target) => path.join(target, rest) },
  ];
}

/** A value with the old folder swapped for the new one (case-insensitive, as Windows paths are). */
export function rewritePath(value: string, fromDir: string, toDir: string): string {
  if (!value) return value;
  for (const p of folderPrefixes(fromDir)) {
    if (value.toLowerCase().startsWith(p.from.toLowerCase())) return p.to(value.slice(p.from.length), toDir);
  }
  return value;
}

export interface ImportResult {
  from: string;
  jobs: number;
  people: number;
  filesCopied: number;
  pathsRewritten: number;
}

/** Imports `fromDir` into `toDataDir`. The target must not have a database yet. */
export function importDataFolder(fromDir: string, toDataDir: string): ImportResult {
  const source = path.join(fromDir, "jobtracker.db");
  if (!fs.existsSync(source)) throw new Error(`No jobtracker.db in ${fromDir}.`);
  const target = path.join(toDataDir, "jobtracker.db");
  if (fs.existsSync(target)) throw new Error(`${target} already exists.`);
  fs.mkdirSync(toDataDir, { recursive: true });

  const src = new DatabaseSync(source, { readOnly: true });
  try {
    src.prepare("VACUUM INTO ?").run(target);
  } finally {
    src.close();
  }

  let filesCopied = 0;
  for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
    if (SKIP.has(entry.name.toLowerCase()) || /\.db(-wal|-shm)?$/i.test(entry.name)) continue;
    const from = path.join(fromDir, entry.name);
    const to = path.join(toDataDir, entry.name);
    if (entry.isDirectory()) {
      fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
      filesCopied += countFiles(to);
    } else if (entry.isFile() && !fs.existsSync(to)) {
      fs.copyFileSync(from, to);
      filesCopied++;
    }
  }

  const db = new DatabaseSync(target);
  let pathsRewritten = 0;
  try {
    db.exec("PRAGMA journal_mode = WAL");
    const rewrite = (table: string, column: string) => {
      const cols = (db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name);
      if (!cols.includes(column)) return;
      const rows = db.prepare(`SELECT rowid AS rid, ${column} AS v FROM ${table} WHERE ${column} != ''`).all() as any[];
      const upd = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE rowid = ?`);
      for (const r of rows) {
        const next = rewritePath(String(r.v), fromDir, toDataDir);
        if (next !== r.v) {
          upd.run(next, r.rid);
          pathsRewritten++;
        }
      }
    };
    rewrite("people", "resume_path");
    rewrite("people", "documents_dir");
    rewrite("jobs", "url");
    const count = (t: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n as number;
    return { from: fromDir, jobs: count("jobs"), people: count("people"), filesCopied, pathsRewritten };
  } finally {
    db.close();
  }
}

function countFiles(dir: string): number {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) n += e.isDirectory() ? countFiles(path.join(dir, e.name)) : 1;
  return n;
}

/** A consistent copy of the live database, for Back up now. */
export function backupDatabase(dbFile: string, backupDir: string): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const out = path.join(backupDir, `jobtracker-${stamp}.db`);
  const db = new DatabaseSync(dbFile, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(out);
  } finally {
    db.close();
  }
  return out;
}
