import { app } from "electron";

/**
 * Runs before any core module loads (it is the first import of index.ts): tells core where the
 * bundled skills are. An installed app keeps them in resources/; a dev run uses the repo root.
 */
if (!process.env.JOBTRACKER_RESOURCES) {
  process.env.JOBTRACKER_RESOURCES = app.isPackaged ? process.resourcesPath : app.getAppPath();
}
