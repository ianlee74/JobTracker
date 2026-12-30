import path from "node:path";
import { getPerson } from "../core/db.js";
import { dataDir, homeDir } from "../core/paths.js";
import { readConfig, type ProviderId } from "../core/config.js";
import {
  companyRunActive, finishRun, getRun, heartbeat, recordSkippedRun, RunLockedError, searchableCompany, searchBlocker, searchSystemPrompt,
  startRun, transcriptDir, updateRun, type Trigger,
} from "../core/search.js";
import { PROVIDERS, statusOf } from "../providers/index.js";
import { ProviderError, type RunRequest, type RunResult } from "../providers/types.js";

/**
 * Runs one person's job search with the provider list: the highest provider that is on and
 * ready, falling back down the list only while the run hasn't added any jobs. One run per
 * person at a time across processes (search_runs lock); heartbeat every 30 s; stopped after
 * the person's max minutes. With `company`, the run searches only that company.
 */

type RunFn = (req: RunRequest, model: string) => Promise<RunResult>;

async function runnerFor(id: ProviderId): Promise<RunFn> {
  if (id === "claude-code") return (await import("../providers/claude-code.js")).claudeCodeRun;
  if (id === "codex") return (await import("../providers/codex.js")).codexRun;
  if (id === "anthropic") return (await import("../providers/anthropic.js")).anthropicRun;
  return (await import("../providers/openai.js")).openaiRun;
}

/** How a CLI starts this app's MCP server. Main sets JOBTRACKER_SELF (env.ts). */
function selfCommand(runId: number) {
  const self = JSON.parse(process.env.JOBTRACKER_SELF ?? "null") as { command: string; args: string[] } | null;
  if (!self) throw new Error("JOBTRACKER_SELF isn't set; searches run from the app.");
  return {
    command: self.command,
    args: [...self.args, "--mcp", "--search-run", String(runId)],
    // CLIs may give MCP servers a trimmed environment: name the data folder outright.
    env: { JOBTRACKER_HOME: homeDir(), JOBTRACKER_DATA_DIR: dataDir() },
  };
}

export interface ActiveRun {
  runId: number;
  personId: number;
  progress: string;
  controller: AbortController;
}

const active = new Map<number, ActiveRun>();

export const activeRuns = () => [...active.values()].map(({ runId, personId, progress }) => ({ runId, personId, progress }));

export function cancelRun(runId: number): boolean {
  const a = active.get(runId);
  if (!a) return false;
  a.controller.abort("cancelled");
  return true;
}

const PROMPT = (name: string, company: string) => `Run ${name}'s job search ${company ? `of ${company}, and only that company, ` : ""}now, following the workflow and the person section in your instructions. Finish with the report.`;

export async function runSearch(
  personId: number,
  triggeredBy: Trigger,
  o: { company?: string; onProgress?: (runId: number, line: string) => void; onStart?: (run: any) => void } = {},
): Promise<any> {
  // A scheduled full search waits for a one-company search rather than being lost to the lock.
  while (triggeredBy !== "manual" && companyRunActive(personId)) await new Promise((r) => setTimeout(r, 5_000));
  const person = getPerson(personId);
  const company = person && o.company ? searchableCompany(personId, o.company) : "";
  const blocker = searchBlocker(person);
  if (blocker) {
    if (person) recordSkippedRun(personId, triggeredBy, blocker, company);
    throw new Error(blocker);
  }

  // Providers that are on and ready, in order.
  const candidates: { id: ProviderId; model: string }[] = [];
  const notReady: string[] = [];
  for (const e of readConfig().providers) {
    if (!e.enabled) continue;
    const st = await statusOf(e.id);
    if (st.ready) candidates.push({ id: e.id, model: e.model || PROVIDERS[e.id].defaultModel });
    else notReady.push(`${PROVIDERS[e.id].title}: ${st.detail}`);
  }
  if (!candidates.length) {
    const msg = notReady.length ? `No AI provider is ready. ${notReady.join(" ")}` : "AI isn't configured. Turn on a provider in Settings → AI.";
    recordSkippedRun(personId, triggeredBy, msg, company);
    throw new Error(msg);
  }

  let run: any;
  try {
    run = startRun(personId, triggeredBy, candidates[0]!.id, candidates[0]!.model, company);
  } catch (err) {
    if (err instanceof RunLockedError) recordSkippedRun(personId, triggeredBy, err.message, company);
    throw err;
  }
  const transcriptPath = path.join(transcriptDir(), `${run.id}.jsonl`);
  updateRun(run.id, { transcript_path: path.relative(dataDir(), transcriptPath).replace(/\\/g, "/") });

  const controller = new AbortController();
  const entry: ActiveRun = { runId: run.id, personId, progress: "Starting…", controller };
  active.set(run.id, entry);
  o.onStart?.(getRun(run.id));
  const beat = setInterval(() => heartbeat(run.id), 30_000);
  const minutes = person.search_max_minutes ?? 30;
  let timedOut = false;
  const limit = setTimeout(() => {
    timedOut = true;
    controller.abort("timed_out");
  }, minutes * 60_000);
  const progress = (line: string) => {
    entry.progress = line;
    o.onProgress?.(run.id, line);
  };

  try {
    const system = searchSystemPrompt(person, { company });
    let lastError: Error | null = null;
    for (const c of candidates) {
      updateRun(run.id, { provider: c.id, model: c.model });
      progress(`Starting ${PROVIDERS[c.id].title}…`);
      try {
        const fn = await runnerFor(c.id);
        const r = await fn({ system, prompt: PROMPT(person.name, company), runId: run.id, mcp: selfCommand(run.id), transcriptPath, signal: controller.signal, onProgress: progress }, c.model);
        updateRun(run.id, { model: r.model });
        return finishRun(run.id, "succeeded", { report: r.text || "(The search finished without a report.)" });
      } catch (err) {
        lastError = err;
        if (controller.signal.aborted) break;
        // Fall back only when another provider can help and nothing was written yet.
        const wrote = (getRun(run.id)?.jobs_added ?? 0) > 0;
        if (!(err instanceof ProviderError) || wrote) break;
        console.error(`[search] ${PROVIDERS[c.id].title} failed (${err.code}): ${err.message}; trying the next provider.`);
      }
    }
    if (controller.signal.aborted) {
      return timedOut
        ? finishRun(run.id, "timed_out", { error: `Stopped after ${minutes} minutes (the run's limit). Jobs already added are kept.` })
        : finishRun(run.id, "cancelled", { error: "Cancelled." });
    }
    return finishRun(run.id, "failed", { error: lastError?.message ?? "The search failed." });
  } finally {
    clearInterval(beat);
    clearTimeout(limit);
    active.delete(run.id);
  }
}
