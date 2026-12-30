import { readConfig, writeConfig } from "./config.js";
import { db, listPeople } from "./db.js";
import { SEARCH_FIELDS } from "../shared/search-fields.js";

/**
 * Whether the first-run setup wizard is due, kept in config.json as `setup`. The first window
 * decides once: a pristine database gets the wizard, anything else (an upgrade) never does.
 */
export interface SetupState {
  status: "pending" | "done";
  step: number;
}

/** The wizard's last step (Finish). */
export const LAST_STEP = 4;

const BLANK_FIELDS = ["preferred_name", "email", "resume_path", "documents_dir", "answers_path", "cover_letter_instructions", "search_criteria", ...SEARCH_FIELDS.map((f) => f.key)];

/** No jobs, companies, contacts or search runs yet. */
export function hasNoRecords(): boolean {
  return ["jobs", "companies", "contacts", "search_runs"].every((t) => !db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get());
}

/**
 * Nothing but the seeded "Default" person. A missing database file isn't the test: `--mcp` can
 * create one before the first window opens.
 */
export function isPristine(): boolean {
  const people = listPeople() as any[];
  const [p] = people;
  return people.length === 1 && p.name === "Default" && !p.search_enabled && BLANK_FIELDS.every((k) => !String(p[k] ?? "").trim()) && hasNoRecords();
}

function saved(): SetupState | null {
  const s = readConfig().setup as Partial<SetupState> | undefined;
  if (s?.status !== "pending" && s?.status !== "done") return null;
  const step = Number(s.step);
  return { status: s.status, step: Number.isInteger(step) && step >= 0 && step <= LAST_STEP ? step : 0 };
}

export function setupState(): SetupState {
  // Automated runs (e2e) on an empty home skip the wizard, without recording a decision.
  if (process.env.JOBTRACKER_NO_FIRST_RUN) return { status: "done", step: 0 };
  return saved() ?? saveSetup({ status: isPristine() ? "pending" : "done", step: 0 });
}

export function saveSetup(patch: Partial<SetupState>): SetupState {
  const next = { ...(saved() ?? { status: "pending" as const, step: 0 }), ...patch };
  if (next.status !== "pending" && next.status !== "done") throw new Error('status must be "pending" or "done"');
  if (!Number.isInteger(next.step) || next.step < 0 || next.step > LAST_STEP) throw new Error(`step must be 0 to ${LAST_STEP}`);
  const setup = { status: next.status, step: next.step };
  writeConfig({ setup });
  return setup;
}
