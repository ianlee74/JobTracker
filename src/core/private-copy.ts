import fs from "node:fs";
import path from "node:path";
import { dataDir, files, homeDir } from "./paths.js";

/**
 * Windows gives a Store-packaged app (the Claude desktop app is one) and everything it starts a
 * private AppData: a new top-level folder they create there lands in
 * %LOCALAPPDATA%\Packages\<app>\LocalCache, where only they see it. Files under a folder that
 * already exists are read and written in place. So if JobTracker first ran inside such an app, a
 * blank private database hides the real one from then on, and Claude sees an empty job list.
 * JobTracker refuses to run on a private copy, and never creates one.
 */
export class PrivateCopyError extends Error {}

/** The packaged app whose private AppData holds this real path, or null. */
export function packageOf(realPath: string): string | null {
  return /[\\/]Packages[\\/]([^\\/]+)[\\/]LocalCache[\\/](?:Local|Roaming)[\\/]/i.exec(realPath)?.[1] ?? null;
}

const real = (p: string) => (fs.existsSync(p) ? fs.realpathSync.native(p) : "");

/** Creates the home folder if needed. Throws PrivateCopyError if JobTracker would use a private copy. */
export function prepareHome(realPath: (p: string) => string = real): void {
  const home = homeDir();
  const created = !fs.existsSync(home);
  fs.mkdirSync(home, { recursive: true });
  // An explicit location was chosen on purpose.
  if (process.env.JOBTRACKER_HOME || process.env.JOBTRACKER_DATA_DIR) return;
  const db = realPath(files.db());
  const where = db || realPath(home);
  const app = packageOf(where);
  if (!app) return;
  if (created) fs.rmdirSync(home); // still empty: don't leave a private copy behind
  throw new PrivateCopyError(
    db
      ? `JobTracker can't see its real database from here. It was started by a packaged app (${app}), and a leftover private copy hides the real data in ${dataDir()}. Nothing was read or changed. To fix it, close JobTracker's connections in that app, move this folder somewhere else, then restart the app: ${path.win32.dirname(path.win32.dirname(db))}`
      : `JobTracker has no data folder yet, and one created from here would be private to the packaged app that started it (${app}). Start JobTracker once from the Start menu, then restart this app.`,
  );
}
