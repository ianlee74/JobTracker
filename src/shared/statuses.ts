/** The job statuses and the reasons for passing on a job, for core and the pages. */

/** In the order a job moves through them, which is also the order of every status picker. */
export const STATUS_GROUPS: { name: string; statuses: string[] }[] = [
  { name: "Deciding", statuses: ["new", "Interested", "Not Interested"] },
  { name: "Applied", statuses: ["Applied", "No Response", "Interviewing", "Offer"] },
  { name: "Finished", statuses: ["Accepted", "Declined Offer", "Rejected", "Withdrew"] },
  { name: "Listing", statuses: ["No Longer Available", "Duplicate"] },
];
export const STATUSES: string[] = STATUS_GROUPS.flatMap(g => g.statuses);

/** Applications the employer still has open. One that has gone quiet counts until it is closed out, as it does for an employer that limits them. */
export const OPEN_APPLICATION_STATUSES: string[] = STATUS_GROUPS.find(g => g.name === "Applied")!.statuses;

export const statusName = (status: string) => (status === "new" ? "New" : status);

/** Merged into Not Interested; older skills, saved filters and app versions still use it. */
export const RETIRED_STATUS = "Not Moving Forward";

/** The status a caller means: any letter case, and the retired name. Unknown ones come back as given. */
export function canonicalStatus(status: unknown): any {
  if (typeof status !== "string") return status;
  const key = status.trim().toLowerCase();
  if (key === RETIRED_STATUS.toLowerCase()) return "Not Interested";
  return STATUSES.find(s => s.toLowerCase() === key) ?? status;
}

/** Why someone passes on a job. A job can have several, stored one per line; free text is allowed too. */
export const REASON_GROUPS: { name: string; reasons: string[] }[] = [
  { name: "The work", reasons: ["Not Interested in the Work", "Not Interested in Industry", "Too Much Travel", "Not Full-Time / Contract"] },
  { name: "My fit", reasons: ["Not Qualified", "Over Qualified"] },
  { name: "Pay", reasons: ["Low Salary", "Missing Benefits"] },
  { name: "Location", reasons: ["Not Remote", "Location Restricted", "Location / Commute"] },
  { name: "The company", reasons: ["Not Interested in Company"] },
  { name: "The listing", reasons: ["Already Applied / Cooldown", "Not a Job Posting"] },
];
/** "Other" stands for a reason nobody put in words. */
export const REJECTION_REASONS: string[] = [...REASON_GROUPS.flatMap(g => g.reasons), "Other"];

/** Offered with the reasons, but it gives the job the Duplicate status: it says nothing about the job. */
export const DUPLICATE_REASON = "Duplicate Job Post";

// Retired names, still accepted from older callers. "Not Interested" adds nothing to the status.
const REASON_ALIASES: Record<string, string> = { "not interested in location": "Location / Commute", "not interested": "" };

/** Reasons as a list: presets spelled and ordered as above, then free text, without repeats. */
export function parseReasons(value: unknown): string[] {
  const lines = (Array.isArray(value) ? value : [value]).flatMap(v => String(v ?? "").split(/\r?\n/));
  const found = new Map<string, string>();
  for (const line of lines) {
    const text = line.trim();
    const key = text.toLowerCase();
    const reason = [...REJECTION_REASONS, DUPLICATE_REASON].find(r => r.toLowerCase() === key) ?? REASON_ALIASES[key] ?? text;
    if (reason && !found.has(reason.toLowerCase())) found.set(reason.toLowerCase(), reason);
  }
  const place = (r: string) => { const i = REJECTION_REASONS.indexOf(r); return i < 0 ? REJECTION_REASONS.length : i; };
  return [...found.values()].sort((a, b) => place(a) - place(b));
}
export const joinReasons = (value: unknown) => parseReasons(value).join("\n");
