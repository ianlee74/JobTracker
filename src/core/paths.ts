import os from "node:os";
import path from "node:path";

/**
 * Where JobTracker keeps its files. Every core module takes its paths from here.
 *
 * - The home folder holds config.json, secrets.json and data/. It defaults to
 *   %LOCALAPPDATA%\JobTracker (as Night Shift does) and is overridden by JOBTRACKER_HOME.
 * - The data folder holds jobtracker.db, documents/, postings/, logos and search runs.
 *   JOBTRACKER_DATA_DIR overrides it (tests, scratch copies of the real database).
 * - The resources folder holds the bundled skills/. The main process sets it to
 *   process.resourcesPath in an installed app; development and tests use the repo root.
 */
function localAppData(): string {
  if (process.platform === "win32") return process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Application Support");
  return process.env.XDG_DATA_HOME ?? path.join(os.homedir(), ".local", "share");
}

export function homeDir(): string {
  return process.env.JOBTRACKER_HOME || path.join(localAppData(), "JobTracker");
}

export function dataDir(): string {
  return process.env.JOBTRACKER_DATA_DIR || path.join(homeDir(), "data");
}

/**
 * What this app's own MCP server is started with by the assistant and by searches: the same folders,
 * named outright, and the same Electron profile. The profile holds the key secrets.json is encrypted
 * with, so with another one no saved key or mailbox sign-in can be read.
 */
export function selfEnv(): Record<string, string> {
  const profile = process.env.JOBTRACKER_PROFILE;
  return { JOBTRACKER_HOME: homeDir(), JOBTRACKER_DATA_DIR: dataDir(), ...(profile ? { JOBTRACKER_PROFILE: profile } : {}) };
}

export function resourcesDir(): string {
  return process.env.JOBTRACKER_RESOURCES || process.cwd();
}

/** The bundled default skills. */
export function bundledSkillsDir(): string {
  return path.join(resourcesDir(), "skills");
}

/** The user's skill overrides (Settings → Skills). */
export function userSkillsDir(): string {
  return path.join(dataDir(), "skills");
}

export const files = {
  config: () => path.join(homeDir(), "config.json"),
  secrets: () => path.join(homeDir(), "secrets.json"),
  windowState: () => path.join(homeDir(), "window-state.json"),
  db: () => path.join(dataDir(), "jobtracker.db"),
  postings: () => path.join(dataDir(), "postings"),
  logos: () => path.join(dataDir(), "company-logos"),
  searchRuns: () => path.join(dataDir(), "search-runs"),
};
