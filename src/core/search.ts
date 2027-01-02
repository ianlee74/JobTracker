import fs from "node:fs";
import path from "node:path";
import { companiesAtLimit, db, favoriteCompanies, getCompany, getPerson, listCompanies, parseJobBoards, SEARCH_TEXT_FIELDS } from "./db.js";
import { bundledSkillsDir, dataDir, userSkillsDir } from "./paths.js";

/**
 * Automated job searches: the per-person search configuration and how it's rendered for the
 * agent, and the `search_runs` records whose heartbeat is the one-run-per-person lock across
 * processes (the window, a Windows scheduled task, the MCP server).
 */

// ---- Configuration ----

export { SEARCH_FIELDS } from "../shared/search-fields.js";
import { SEARCH_FIELDS } from "../shared/search-fields.js";
import { criteriaLines, hasSearchBasics, normalizeCriteria } from "../shared/search-criteria.js";

export interface Schedule {
  days: number[]; // 1 = Monday … 7 = Sunday
  time: string; // "HH:MM", local time
}

export function parseSchedule(raw: unknown): Schedule | null {
  try {
    const s = typeof raw === "string" ? (raw.trim() ? JSON.parse(raw) : null) : raw;
    if (!s || !Array.isArray(s.days) || typeof s.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(s.time)) return null;
    const days = [...new Set(s.days.map(Number).filter((d: number) => Number.isInteger(d) && d >= 1 && d <= 7))].sort() as number[];
    return days.length ? { days, time: s.time } : null;
  } catch {
    return null;
  }
}

/** Why a person's search can't run, or null. The old skills had the same rule: never guess. */
export function searchBlocker(person: any): string | null {
  if (!person) return "No such person.";
  if (!hasSearchBasics(person)) {
    return `${person.name}'s search has no candidate profile or requirements yet. Fill them in under Settings → Job search.`;
  }
  return null;
}

/** The tracked company a one-company search is for, by its exact name. Throws when it can't be searched. */
export function searchableCompany(personId: number, name: string): string {
  const [company] = listCompanies({ personId, names: [name] });
  if (!company) throw new Error(`${name} isn't a tracked company.`);
  if (company.not_interested) throw new Error(`${company.name} is marked Not Interested, so its jobs would stay hidden. Clear that first.`);
  if (company.at_application_limit) throw new Error(`${limitText(company)} Search it again once one of them closes, or change the limit on its page.`);
  return company.name;
}

const limitText = (c: any) => `${c.name} allows ${c.max_open_applications} open application${c.max_open_applications === 1 ? "" : "s"} at a time, and you have ${c.open_applications}.`;

/** The favorites every full run checks before its general search. Kept in the person section, not only the skill, so a customized skill follows it too. */
function renderFavorites(personId: number | undefined, full: Set<string>): string[] {
  const favorites = favoriteCompanies(personId).filter((c) => !full.has(c.name));
  if (!favorites.length) return [];
  return [
    "",
    "## Favorite companies (search these first, every run)",
    "",
    "Before any general search, look for matching openings at every company below: open each of its job boards, or, where none is listed, find its careers page and save it with `update_company` (`add_job_boards`). If a board comes back empty or without its listings, open it with `read_web_page`; if that can't read it either, try a web search limited to that company's careers site. Only then search generally. Favorites must pass the same hard requirements as any other company.",
    "",
    "In the report, include a **Favorite companies** list with every company below and its result: checked (with the number of matches), couldn't be read, or not reached.",
    "",
    ...favorites.map((c) => `- ${c.name}: ${c.job_boards.length ? c.job_boards.join(" , ") : `no job board saved${c.website ? ` (website: ${c.website})` : ""}`}`),
  ];
}

/** The companies where the person has no application left to open. Here, not only in the skill, for the same reason as the favorites. */
function renderAtLimit(full: any[]): string[] {
  if (!full.length) return [];
  return [
    "",
    "## At their application limit (skip these)",
    "",
    "These companies limit how many applications one candidate can have open at once, and the person has reached that limit. Don't search them, verify their postings or add their jobs, even ones that are also favorites: `add_jobs` leaves them out. Still check their tracked jobs in Step 4. In the report, name them in one line as skipped for now.",
    "",
    ...full.map((c) => `- ${c.name}: ${c.open_applications} open, limit ${c.max_open_applications}`),
  ];
}

/** The structured requirements with the free-text ones after them, then what only ranks a job higher. */
function renderRequirements(person: any): string[] {
  const { must, nice } = criteriaLines(normalizeCriteria(person.search_criteria));
  const other = String(person.search_requirements ?? "").trim();
  const parts: string[] = [];
  if (must.length || other) {
    parts.push("", "## Hard requirements", "", ...must.map((l) => `- ${l}`));
    if (must.length) parts.push("", "When a posting doesn't mention something required here, such as a benefit, keep the job and say in its fit text what to check. Skip it when the posting rules the requirement out. A rule above about missing information wins over this one.");
    if (other) parts.push(...(must.length ? [""] : []), other);
  }
  if (nice.length) parts.push("", "## Nice to have", "", "Rank jobs that offer these higher. Never drop a job for lacking one.", "", ...nice.map((l) => `- ${l}`));
  return parts;
}

/** The person section of the search prompt, with fixed headings. Empty fields are left out, and so are the favorites when the run is for one company. */
export function renderPersonSection(person: any, company = ""): string {
  const parts = [`# Person: ${person.name}`, "", `Pass \`person: "${person.name}"\` to every JobTracker tool that takes one.`];
  for (const f of SEARCH_FIELDS) {
    if (f.key === "search_requirements") {
      parts.push(...renderRequirements(person));
      continue;
    }
    const v = String(person[f.key] ?? "").trim();
    if (!v) continue;
    parts.push("", `## ${f.heading}`, "");
    if (f.key === "search_instructions") parts.push("These add to the hard requirements above; they never relax them.", "");
    parts.push(v);
  }
  if (!company) {
    const full = companiesAtLimit(person.id);
    parts.push(...renderFavorites(person.id, new Set(full.map((c) => c.name))), ...renderAtLimit(full));
  }
  parts.push("", "## Selection policy", "", `Curate at most ${person.search_max_jobs ?? 10} jobs (a curated top ${person.search_max_jobs ?? 10}).`);
  return parts.join("\n");
}

export function searchConfig(person: any) {
  const fields = Object.fromEntries(SEARCH_FIELDS.map((f) => [f.key, person[f.key] ?? ""]));
  return {
    person: person.name,
    person_id: person.id,
    fields,
    criteria: normalizeCriteria(person.search_criteria),
    favorite_companies: favoriteCompanies(person.id),
    companies_at_application_limit: companiesAtLimit(person.id).map((c) => ({ name: c.name, open_applications: c.open_applications, max_open_applications: c.max_open_applications })),
    ready: !searchBlocker(person),
    blocker: searchBlocker(person),
    rendered: renderPersonSection(person),
    limits: { max_jobs: person.search_max_jobs ?? 10, max_minutes: person.search_max_minutes ?? 30 },
    schedule: { enabled: !!person.search_enabled, ...(parseSchedule(person.search_schedule) ?? { days: [], time: "" }), windows_task: !!person.search_use_windows_task },
  };
}

/** The search engine skill: data/skills override (Settings → Skills), else the bundled copy. */
export function searchSkill(): string {
  for (const dir of [userSkillsDir(), bundledSkillsDir()]) {
    const file = path.join(dir, "jobtracker-job-search", "SKILL.md");
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8").replace(/^---[\s\S]*?---\s*/, "");
  }
  throw new Error("The jobtracker-job-search skill is missing from this installation.");
}

/** What a one-company run does differently. Last in the prompt, because it overrides the skill's wider search. */
function renderCompanyScope(person: any, name: string): string[] {
  if (!name) return [];
  const c = getCompany(name, { personId: person.id });
  const boards = parseJobBoards(c.job_boards);
  return [
    "",
    `## Only one company: ${name}`,
    "",
    `This run is a search of ${name} alone. Where the workflow above says to search favorites, other companies or everywhere, don't.`,
    "",
    `- Its job boards: ${boards.length ? boards.join(" , ") : `none saved${c.website ? `. Its website is ${c.website}` : ""}. Find its careers page and save it with \`update_company\` (\`add_job_boards\`)`}.`,
    "- Search the boards thoroughly: every role category, and every page of matching results. The hard requirements still apply.",
    `- In Step 0, only look up this company: \`list_jobs\` with \`company: "${name}"\` for what is already tracked, and \`list_companies\` with \`names: ["${name}"]\`.`,
    `- In add_jobs, set \`company\` to exactly "${name}". Jobs under any other company name are refused.`,
    `- In Step 4, only check ${name}'s jobs.`,
    `- The report covers only ${name}: what was added, openings that came close and why they were left out, and whether its boards could be read. Leave out the Favorite companies list.`,
  ];
}

/** The whole system prompt for one run: a full search, or one company's. */
export function searchSystemPrompt(person: any, { company = "", now = new Date() }: { company?: string; now?: Date } = {}): string {
  const date = now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  return [
    searchSkill(),
    "",
    "---",
    "",
    renderPersonSection(person, company),
    "",
    "---",
    "",
    "# This run",
    "",
    `- You are running ${person.name}'s automated job search inside the JobTracker app, with no one watching. Don't ask questions; make reasonable choices and say what you assumed in the report.`,
    `- Today is ${date}.`,
    `- add_jobs accepts at most ${person.search_max_jobs ?? 10} jobs this run; when it reports "limit reached", stop adding and write the report.`,
    "- In add_jobs, give every job its summary, expectations, work_mode, travel and posting_skills, from the posting you read. The expectations are only what is unusual or doesn't match the candidate profile.",
    `- You have about ${person.search_max_minutes ?? 30} minutes. Leave time for Step 3 (writing) and the report.`,
    "- There are no subagents here: do the work yourself.",
    "- When a job board or posting comes back empty, cut off or without its listings from a plain fetch, open it with `read_web_page`, which runs the page's scripts. Do that before falling back to a web search or reporting that it couldn't be read.",
    "- update_job in this run can only mark a `new` or `Interested` job \"No Longer Available\" (Step 4). Record the ones you found still open with confirm_jobs_open.",
    "- The report is shown in JobTracker's Searches view: Markdown, short, no link to localhost.",
    ...renderCompanyScope(person, company),
  ].join("\n");
}

// ---- Run records ----

export type RunStatus = "running" | "succeeded" | "failed" | "cancelled" | "timed_out";
export type Trigger = "manual" | "schedule" | "task" | "catch_up";
const STALE_MS = 2 * 60_000;

export class RunLockedError extends Error {}

const now = () => new Date().toISOString();

/** Marks running rows whose heartbeat stopped (a crashed or killed process) as interrupted. */
export function sweepStaleRuns(personId?: number) {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  db.prepare(
    `UPDATE search_runs SET status = 'failed', finished_at = ?, error = CASE WHEN error = '' THEN 'Interrupted (the process running it stopped).' ELSE error END
     WHERE status = 'running' AND COALESCE(heartbeat_at, started_at) < ? ${personId ? "AND person_id = ?" : ""}`,
  ).run(...([now(), cutoff, ...(personId ? [personId] : [])] as any[]));
}

/** Claims the person's lock and creates the run row, or throws RunLockedError. Atomic across processes. */
export function startRun(personId: number, triggeredBy: Trigger, provider: string, model: string, company = ""): any {
  db.exec("BEGIN IMMEDIATE");
  try {
    sweepStaleRuns(personId);
    const running = db.prepare("SELECT id FROM search_runs WHERE person_id = ? AND status = 'running'").get(personId);
    if (running) throw new RunLockedError(`A search for ${getPerson(personId)?.name ?? "this person"} is already running.`);
    const t = now();
    const info = db
      .prepare("INSERT INTO search_runs (person_id, triggered_by, provider, model, status, started_at, heartbeat_at, pid, company) VALUES (?, ?, ?, ?, 'running', ?, ?, ?, ?)")
      .run(personId, triggeredBy, provider, model, t, t, process.pid, company);
    db.exec("COMMIT");
    return getRun(Number(info.lastInsertRowid));
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** A run that never started (locked, not configured), recorded so the Searches view shows why. */
export function recordSkippedRun(personId: number, triggeredBy: Trigger, error: string, company = "") {
  const t = now();
  db.prepare("INSERT INTO search_runs (person_id, triggered_by, provider, status, started_at, finished_at, error, company) VALUES (?, ?, '', 'failed', ?, ?, ?, ?)").run(personId, triggeredBy, t, t, error, company);
}

export function heartbeat(runId: number) {
  db.prepare("UPDATE search_runs SET heartbeat_at = ? WHERE id = ? AND status = 'running'").run(now(), runId);
}

export function updateRun(runId: number, fields: Partial<{ provider: string; model: string; transcript_path: string; report: string }>) {
  const keys = Object.keys(fields).filter((k) => ["provider", "model", "transcript_path", "report"].includes(k));
  if (!keys.length) return;
  db.prepare(`UPDATE search_runs SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => (fields as any)[k]), runId);
}

export function finishRun(runId: number, status: Exclude<RunStatus, "running">, o: { report?: string; error?: string } = {}) {
  db.prepare("UPDATE search_runs SET status = ?, finished_at = ?, report = COALESCE(?, report), error = COALESCE(?, error) WHERE id = ? AND status = 'running'").run(
    status,
    now(),
    o.report ?? null,
    o.error ?? null,
    runId,
  );
  return getRun(runId);
}

/** add_jobs in a search run: how many more it may add, and the counters. */
export function runAllowance(runId: number): { remaining: number; run: any } {
  const run = getRun(runId);
  if (!run) throw new Error(`No search run ${runId}`);
  const person = getPerson(run.person_id);
  return { remaining: Math.max(0, (person?.search_max_jobs ?? 10) - run.jobs_added), run };
}

export function countRunJobs(runId: number, added: number, skipped: number) {
  db.prepare("UPDATE search_runs SET jobs_added = jobs_added + ?, jobs_skipped = jobs_skipped + ? WHERE id = ?").run(added, skipped, runId);
}

export function getRun(id: number): any {
  const r = db.prepare("SELECT search_runs.*, people.name AS person_name FROM search_runs LEFT JOIN people ON people.id = search_runs.person_id WHERE search_runs.id = ?").get(id);
  return r ?? null;
}

export function listRuns({ personId, limit = 100 }: { personId?: number; limit?: number } = {}): any[] {
  sweepStaleRuns();
  return db
    .prepare(
      `SELECT search_runs.*, people.name AS person_name FROM search_runs LEFT JOIN people ON people.id = search_runs.person_id
       ${personId ? "WHERE person_id = ?" : ""} ORDER BY started_at DESC, id DESC LIMIT ?`,
    )
    .all(...([...(personId ? [personId] : []), limit] as any[]));
}

/** Whether a one-company search is running for a person, in any process. */
export function companyRunActive(personId: number): boolean {
  sweepStaleRuns(personId);
  return !!db.prepare("SELECT 1 FROM search_runs WHERE person_id = ? AND status = 'running' AND company != ''").get(personId);
}

/** The latest full run for a person that started at or after `since` (catch-up). One company's search doesn't stand in for it. */
export function runSince(personId: number, since: Date): any {
  return db.prepare("SELECT * FROM search_runs WHERE person_id = ? AND company = '' AND started_at >= ? ORDER BY started_at DESC LIMIT 1").get(personId, since.toISOString()) ?? null;
}

export function transcriptDir(): string {
  const d = path.join(dataDir(), "search-runs");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export { SEARCH_TEXT_FIELDS };
