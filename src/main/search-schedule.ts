import { Notification } from "electron";
import { getPerson, listPeople } from "../core/db.js";
import { readConfig } from "../core/config.js";
import { parseSchedule, runSince, type Schedule, type Trigger } from "../core/search.js";
import { activeRuns, cancelRun, runSearch } from "../search/runner.js";
import { installScheduledTask, removeScheduledTask } from "../search/scheduled-task.js";
import { context } from "./app-events.js";

/**
 * Searches in the main process: starting runs (Run now, the in-app schedule, catch-up, a
 * scheduled task handed over from a headless start), progress for the Searches view, toasts, and
 * keeping each person's scheduled task (Windows task or macOS launch agent) in step with their settings.
 */

function broadcast(topic: string, data?: unknown) {
  context()?.broadcast(topic, data);
}

function toast(title: string, body: string) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, silent: false });
  n.on("click", () => {
    context()?.showWindow();
    broadcast("app.navigate", { view: "searches" });
  });
  n.show();
}

/**
 * Starts a run and resolves once it has started (or failed to start), so callers get the run
 * id at once; the run itself carries on. `quiet` skips the "already running" toast; `company`
 * searches only that company.
 */
export function startSearch(personId: number, trigger: Trigger, o: { quiet?: boolean; company?: string } = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    let started = false;
    const done = runSearch(personId, trigger, {
      company: o.company,
      onStart: (run) => {
        started = true;
        broadcast("search.changed", { runId: run.id });
        resolve(run);
      },
      onProgress: (runId, line) => broadcast("search.progress", { runId, line }),
    });
    done.then(
      (run) => {
        broadcast("search.changed", { runId: run.id });
        broadcast("db.changed");
        const search = `${run.person_name ?? ""}'s ${run.company || "job"} search`;
        if (run.status === "succeeded") toast(`${search} finished`, `${run.jobs_added} job${run.jobs_added === 1 ? "" : "s"} added.`);
        else if (run.status === "timed_out") toast(`${search} hit its time limit`, `${run.jobs_added} job${run.jobs_added === 1 ? "" : "s"} added before it stopped.`);
        else if (run.status === "failed") toast(`${search} failed`, String(run.error).slice(0, 200));
      },
      (err) => {
        broadcast("search.changed", {});
        if (!started) reject(err);
        // A scheduled run that couldn't start (not configured, no provider) says so; a lock
        // conflict is recorded but stays quiet.
        if (!o.quiet && trigger !== "manual" && !/already running/.test(err.message)) {
          toast(`${getPerson(personId)?.name ?? "A"} job search couldn't start`, err.message.slice(0, 200));
        }
      },
    );
  });
}

export function cancelSearch(runId: number): boolean {
  return cancelRun(runId);
}

export { activeRuns };

// ---- Schedule ----

const ymd = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const isoDay = (d: Date) => ((d.getDay() + 6) % 7) + 1; // Monday = 1 … Sunday = 7

/** Today's scheduled time for a schedule, or null when today isn't a scheduled day. */
export function scheduledToday(s: Schedule, now = new Date()): Date | null {
  if (!s.days.includes(isoDay(now))) return null;
  const [h, m] = s.time.split(":").map(Number);
  const at = new Date(now);
  at.setHours(h!, m!, 0, 0);
  return at;
}

const fired = new Set<string>();
let timer: NodeJS.Timeout | null = null;

/** In-app schedule: every 30 s, start any run whose time has come (and not one a scheduled task covers). */
export function startScheduler() {
  if (timer) return;
  timer = setInterval(() => tick(), 30_000);
  timer.unref?.();
  // Catch-up: a scheduled time that passed today with no run since (the app was closed).
  if (readConfig().catchUp !== false) {
    for (const p of listPeople()) {
      const s = parseSchedule(p.search_schedule);
      if (!p.search_enabled || !s) continue;
      const at = scheduledToday(s);
      if (!at || at > new Date()) continue;
      fired.add(`${p.id}:${ymd(at)}`);
      if (runSince(p.id, at)) continue;
      void startSearch(p.id, "catch_up").catch(() => {});
    }
  }
}

function tick(now = new Date()) {
  for (const p of listPeople()) {
    const s = parseSchedule(p.search_schedule);
    if (!p.search_enabled || !s) continue;
    const at = scheduledToday(s, now);
    if (!at || now < at || now.getTime() - at.getTime() > 10 * 60_000) continue;
    const key = `${p.id}:${ymd(at)}`;
    if (fired.has(key)) continue;
    fired.add(key);
    // The scheduled task starts this one (and hands it to the app when it's open).
    if (p.search_use_windows_task) continue;
    if (runSince(p.id, at)) continue;
    void startSearch(p.id, "schedule").catch(() => {});
  }
}

/** Keeps a person's scheduled task in step with their settings. */
export async function personScheduleChanged(person: any) {
  const s = parseSchedule(person.search_schedule);
  if (person.search_enabled && person.search_use_windows_task && s) {
    const self = JSON.parse(process.env.JOBTRACKER_SELF ?? "null") as { command: string; args: string[] };
    await installScheduledTask({ personId: person.id, personName: person.name, schedule: s, maxMinutes: person.search_max_minutes ?? 30, command: self.command, args: self.args });
  } else {
    await removeScheduledTask(person.id);
  }
}

export async function personDeleted(personId: number) {
  await removeScheduledTask(personId);
}
