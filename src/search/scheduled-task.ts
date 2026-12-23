import type { Schedule } from "../core/search.js";
import { installAgent, removeAgent } from "./mac-task.js";
import { installTask, removeTask } from "./windows-task.js";

/**
 * The operating system's scheduler for "Also run when JobTracker is closed": a Windows scheduled
 * task, or a macOS launch agent. Elsewhere there is none.
 *
 * Tasks are named by person id alone, so a copy with its own JOBTRACKER_HOME (tests, side-by-side
 * setups) must not touch them: it would replace or delete the installed app's.
 */
const ownHome = () => Boolean(process.env.JOBTRACKER_HOME);

export async function installScheduledTask(o: { personId: number; personName: string; schedule: Schedule; maxMinutes: number; command: string; args: string[] }) {
  if (ownHome()) throw new Error("A copy with its own JOBTRACKER_HOME can't run searches while it is closed.");
  if (process.platform === "win32") return installTask(o);
  if (process.platform === "darwin") return installAgent(o);
  throw new Error("Running searches while JobTracker is closed isn't available on this system.");
}

export async function removeScheduledTask(personId: number) {
  if (ownHome()) return;
  if (process.platform === "win32") return removeTask(personId);
  if (process.platform === "darwin") return removeAgent(personId);
}
