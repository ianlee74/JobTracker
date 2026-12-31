import { parseReasons } from "./statuses.js";

/**
 * The numbers on the Analytics page. Pure: core reads the rows, the page picks the period, and days
 * are the viewer's own (a job marked Applied at 11 PM counts for that day, not for UTC's).
 */
export interface StatusChange { status: string; changed_at: string; estimated?: number | boolean }

export interface Milestones {
  applied_at: string | null;
  /** The day is a guess: the job was applied to before the app kept a history. */
  applied_estimated: boolean;
  heard_at: string | null;
  interviewed_at: string | null;
  offer_at: string | null;
}

export interface AnalyticsJob extends Milestones {
  id: number;
  date_found: string;
  status: string;
  rejection_reason: string;
  referred_by: string;
  via_recruiter: number;
}

// Arrow keys on a status drop-down save every status they pass, so one left this soon was never meant.
const PASSING_MS = 60_000;

/** When a job was applied to, answered, interviewed for and offered, from its status changes, oldest first. */
export function milestones(changes: StatusChange[]): Milestones {
  const m: Milestones = { applied_at: null, applied_estimated: false, heard_at: null, interviewed_at: null, offer_at: null };
  const reach = (at: string, estimated: boolean, ...keys: ("heard_at" | "interviewed_at" | "offer_at")[]) => {
    if (!m.applied_at) { m.applied_at = at; m.applied_estimated = estimated; }
    for (const k of keys) m[k] ??= at;
  };
  changes.forEach((c, i) => {
    const next = changes[i + 1];
    if (next && !c.estimated && Date.parse(next.changed_at) - Date.parse(c.changed_at) < PASSING_MS) return;
    const at = c.changed_at;
    const guess = Boolean(c.estimated);
    switch (c.status) {
      // Back to an earlier stage: what came after it was a mistake.
      case "new": case "Interested":
        Object.assign(m, { applied_at: null, applied_estimated: false, heard_at: null, interviewed_at: null, offer_at: null });
        break;
      case "Applied":
        reach(at, guess);
        m.heard_at = m.interviewed_at = m.offer_at = null;
        break;
      case "Interviewing":
        reach(at, guess, "heard_at", "interviewed_at");
        m.offer_at = null;
        break;
      case "Offer": case "Accepted": case "Declined Offer":
        reach(at, guess, "heard_at", "interviewed_at", "offer_at");
        break;
      case "Rejected": reach(at, guess, "heard_at"); break;
      case "No Response": case "Withdrew": reach(at, guess); break;
      // Any other status closes the job and leaves what it reached.
    }
  });
  return m;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const keyDate = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (key: string, n: number) => { const d = keyDate(key); d.setDate(d.getDate() + n); return dayKey(d); };
const daysBetween = (a: string, b: string) => Math.round((keyDate(b).getTime() - keyDate(a).getTime()) / 86_400_000);
const dayOf = (iso: string) => dayKey(new Date(iso));

/** More days than this are shown by week. */
export const MAX_DAILY = 92;

export interface Bucket { from: string; to: string; count: number }
export interface Funnel { applied: number; heard: number; interviewed: number; offers: number }

const funnel = (jobs: AnalyticsJob[]): Funnel => ({
  applied: jobs.length,
  heard: jobs.filter(j => j.heard_at).length,
  interviewed: jobs.filter(j => j.interviewed_at).length,
  offers: jobs.filter(j => j.offer_at).length,
});

const MAX_REASONS = 8;
const tally = (names: string[]) => {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

/** days: how many days up to and including today, or null for all time. */
export function summarize(jobs: AnalyticsJob[], days: number | null, now = new Date()) {
  const today = dayKey(now);
  const applications = jobs.filter(j => j.applied_at).map(j => ({ ...j, day: dayOf(j.applied_at!) }));
  const first = applications.reduce((min, j) => (j.day < min ? j.day : min), today);
  const start = days == null ? first : addDays(today, 1 - days);
  const sent = applications.filter(j => j.day >= start);
  const found = jobs.filter(j => days == null || j.date_found.slice(0, 10) >= start);

  // Someone who began last week is not averaged over the empty weeks before.
  const activeDays = daysBetween(first > start ? first : start, today) + 1;
  const byDay = new Map<string, number>();
  for (const j of sent) byDay.set(j.day, (byDay.get(j.day) ?? 0) + 1);
  const best = [...byDay].reduce<{ day: string; count: number } | null>((b, [day, count]) => (!b || count > b.count || (count === b.count && day > b.day) ? { day, count } : b), null);

  const span = daysBetween(start, today) + 1;
  const weekly = span > MAX_DAILY;
  const buckets: Bucket[] = [];
  // Weeks end today, so the last one is never a stub; the first may be.
  for (let to = today; to >= start; to = addDays(to, weekly ? -7 : -1)) {
    let from = weekly ? addDays(to, -6) : to;
    if (from < start) from = start;
    let count = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) count += byDay.get(d) ?? 0;
    buckets.unshift({ from, to, count });
  }

  // Compared only with a whole period in which the person was already applying.
  const before = days == null ? null : addDays(start, -days);
  const previous = before && first <= before ? applications.filter(j => j.day >= before && j.day < start).length : null;

  const waits = sent.filter(j => j.heard_at && !j.applied_estimated)
    .map(j => Math.max(0, daysBetween(j.day, dayOf(j.heard_at!)))).sort((a, b) => a - b);
  const mid = waits.length >> 1;
  const medianWait = waits.length ? (waits.length % 2 ? waits[mid] : Math.round((waits[mid - 1] + waits[mid]) / 2)) : null;

  const passed = found.filter(j => j.status === "Not Interested");
  const unexplained = passed.filter(j => !j.rejection_reason).length;
  const source = (j: AnalyticsJob) => (j.referred_by ? "Referral" : j.via_recruiter ? "Recruiter" : "Applied directly");
  return {
    found: found.length,
    funnel: funnel(sent),
    previous,
    perDay: sent.length / activeDays,
    best,
    weekly,
    buckets,
    medianWait,
    estimated: sent.filter(j => j.applied_estimated).length,
    statuses: tally(sent.map(j => j.status)),
    sources: ["Referral", "Recruiter", "Applied directly"]
      .map(name => ({ name, ...funnel(sent.filter(j => source(j) === name)) })).filter(s => s.applied),
    passed: passed.length,
    /** A job counts under each of its reasons. The most common ones, then the jobs without any. */
    reasons: [
      ...tally(passed.flatMap(j => parseReasons(j.rejection_reason))).slice(0, MAX_REASONS),
      ...(unexplained ? [{ name: "No reason given", count: unexplained }] : []),
    ],
  };
}
