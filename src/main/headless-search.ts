import { app } from "electron";

/** `JobTracker.exe --run-search <person>`: a job search with no window (Windows scheduled task). */
export async function runHeadlessSearch(_argv: string[]) {
  await app.whenReady();
  console.error("Job searches are not available yet.");
  app.exit(1);
}
