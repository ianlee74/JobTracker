import type { Schedule } from "../core/search.js";
import { installAgent, removeAgent } from "./mac-task.js";
import { installTask, removeTask } from "./windows-task.js";

/**
 * The operating system's scheduler for "Also run when JobTracker is closed": a Windows scheduled
 * task, or a macOS launch agent. Elsewhere there is none.
 */
export async function installScheduledTask(o: { personId: number; personName: string; schedule: Schedule; maxMinutes: number; command: string; args: string[] }) {
  if (process.platform === "win32") return installTask(o);
  if (process.platform === "darwin") return installAgent(o);
  throw new Error("Running searches while JobTracker is closed isn't available on this system.");
}

export async function removeScheduledTask(personId: number) {
  if (process.platform === "win32") return removeTask(personId);
  if (process.platform === "darwin") return removeAgent(personId);
}
