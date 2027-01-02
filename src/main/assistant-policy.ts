import path from "node:path";
import type { Report } from "../shared/report.js";
import { dollars, parseSalary, salaryProblems, type PayRange } from "../shared/salary.js";

/**
 * What the assistant may do by itself. Claude Code asks about every browser action and every
 * JobTracker tool that isn't on its allow list; this answers what filling in the queued
 * applications needs, and leaves the rest to the person as a card in the assistant's panel.
 * Submitting is recognized from the button's own name (as Claude read it from the page) and from
 * Claude's description of the click, so it backs up the skill's "never submit" rule; it can't
 * recognize every site's final button.
 */
export interface PolicyContext {
  /** Hosts the person queued a job on, or allowed in this session. */
  sites: Set<string>;
  /** Folders and files Claude may read and attach. */
  files: string[];
  /** Names of page elements by "tab:ref", from Claude's own page reads. */
  labels: Map<string, string>;
  /** Whether a job is in the person's queue: Claude may update those without asking. */
  queued?: (jobId: number) => boolean;
  /** The posted salary range of a queued job. */
  salary?: (jobId: number) => PayRange | null;
  /** Salaries outside the posted range the person agreed to, as "job:problem". */
  salaryOk: Set<string>;
  /** Whether Claude may run code it writes on pages: asked once for the whole app. undefined: not yet. */
  pageCode?: () => boolean | undefined;
  setPageCode?: (allow: boolean) => void;
  /** What changes to the person's standard answers would do, row by row; throws when they can't be made. */
  answerChanges?: (changes: any) => string;
  /** The person this conversation is for. */
  person?: string;
  /** The person's saved standard answer to exactly this question. */
  savedAnswer?: (question: string) => string | null;
  /** The company of a queued job. */
  company?: (jobId: number) => string | undefined;
  /** When Claude pressed Submit on this job's form, as an ISO time; undefined when it didn't. */
  pressedAt?: (jobId: number) => string | undefined;
  /** Why Submit can't be pressed in these tabs now, or "": another application at the company isn't through yet. */
  submitRefusal?: (tabIds: unknown[]) => string;
  /** Whether the person approved submitting the application in this tab. */
  maySubmit?: (tabId: unknown) => boolean;
}

export type Decision =
  | { act: "allow"; input?: any }
  | { act: "deny"; message: string }
  | { act: "ask"; title: string; detail: string; allowLabel: string; denyLabel?: string; sites?: string[]; refusal?: string; warning?: boolean; input?: any; salaryKeys?: string[]; pageCode?: boolean; answers?: AnswerChoice[]; report?: Report };

/** One of the answers Claude wants to add to the standard answers: whether to keep it, and its text as the person wants it. */
export interface AnswerChoice {
  question: string;
  answer: string;
  section?: string;
  /** The saved answer this one takes the place of; answer is null when the file has no such question. */
  replaces?: { question: string; answer: string | null };
  keep: boolean;
}

/** JobTracker tools that never need asking; also given to Claude Code as its allow list. */
export const QUEUE_TOOLS = ["next_application", "finish_application", "get_application_profile", "get_job"].map((t) => `mcp__jobtracker__${t}`);

const CHROME = "mcp__claude-in-chrome__";
const CODE = "javascript_tool";
const NO_PASSWORDS = "JobTracker never lets Claude type passwords. Record the job as needs_you so the person can sign in.";
const TAB_TOOLS = new Set(["tabs_context_mcp", "tabs_create_mcp", "tabs_close_mcp", "resize_window", "list_connected_browsers"]);
const PAGE_TOOLS = new Set(["navigate", "computer", "find", "form_input", "get_page_text", "read_page", "file_upload", "upload_image", "read_console_messages"]);
const CLICKS = new Set(["left_click", "double_click", "triple_click", "key"]);

const SUBMIT = /\bsubmit(s|ting)?\b|\bsends? (in )?(my |the |your |this )?application\b|\b(finish|complet|finali[sz])e?(s|es|ing)? (and send )?(my |the |your |this )?application\b/i;
const NOT_SUBMIT = /\b(without|not|before|don't|doesn't|never) submit/i;
const PASSWORD = /\bpass(word|code|phrase)\b/i;
export const isSubmit = (text: string) => SUBMIT.test(text) && !NOT_SUBMIT.test(text);

export function hostOf(url: unknown): string {
  const s = String(url ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(/^[a-z][\w+.-]*:\/\//i.test(s) ? s : `https://${s}`);
    return /^https?:$/.test(u.protocol) ? u.host.toLowerCase() : "";
  } catch {
    return "";
  }
}

/** "boards.greenhouse.io" and "job-boards.greenhouse.io" are one site; "a.co.uk" and "b.co.uk" are not. */
export function siteOf(host: string): string {
  if (/^[\d.]+(:\d+)?$|^\[/.test(host)) return host;
  const parts = host.split(".");
  const secondLevel = parts.length > 2 && parts.at(-1)!.length === 2 && /^(co|com|org|net|gov|ac|edu)$/.test(parts.at(-2)!);
  return parts.slice(secondLevel ? -3 : -2).join(".");
}

export function siteAllowed(host: string, sites: Set<string>): boolean {
  return [...sites].some((s) => siteOf(s) === siteOf(host));
}

export function fileAllowed(file: unknown, allowed: string[]): boolean {
  if (typeof file !== "string" || !path.isAbsolute(file)) return false;
  return allowed.some((a) => {
    const rel = path.relative(path.resolve(a), path.resolve(file));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
}

interface Action {
  name: string;
  input: any;
}

/** A batch holds several browser actions; everything else is one. */
export function actionsOf(tool: string, input: any): Action[] {
  const name = tool.startsWith(CHROME) ? tool.slice(CHROME.length) : tool;
  if (name !== "browser_batch") return [{ name, input: input ?? {} }];
  return (Array.isArray(input?.actions) ? input.actions : []).map((a: any) => ({ name: String(a?.name ?? "").replace(CHROME, ""), input: a?.input ?? {} }));
}

const labelOf = (a: Action, ctx: PolicyContext) => (a.input.ref ? ctx.labels.get(`${a.input.tabId}:${a.input.ref}`) ?? "" : "");

function submits(a: Action, ctx: PolicyContext): boolean {
  if (a.name === "computer") return CLICKS.has(a.input.action) && (isSubmit(String(a.input.action_summary ?? "")) || isSubmit(labelOf(a, ctx)));
  const code = a.name === CODE ? String(a.input.text ?? "") : "";
  return /\b(request)?submit\s*\(/i.test(code) || (/submit/i.test(code) && /\bclick\b|dispatchEvent/.test(code));
}

/** The tabs whose form these actions submit. */
export const submittedTabs = (tool: string, input: any, ctx: PolicyContext): unknown[] =>
  actionsOf(tool, input).filter((a) => submits(a, ctx)).map((a) => a.input.tabId);

/** The names that decide what Claude may do. The page keeps its refs over a restart, so these are kept too. */
export const guardedLabels = (labels: Map<string, string>) => [...labels].filter(([, name]) => isSubmit(name) || PASSWORD.test(name));

/** The tabs whose form these actions fill in. */
export function filledTabs(tool: string, input: any): unknown[] {
  return actionsOf(tool, input)
    .filter((a) => ["form_input", "file_upload", CODE].includes(a.name) || (a.name === "computer" && a.input.action === "type"))
    .map((a) => a.input.tabId).filter((t) => t != null);
}

/** `request` is Claude Code's can_use_tool request. */
export function decide(request: any, ctx: PolicyContext): Decision {
  const tool = String(request?.tool_name ?? "");
  const input = request?.input ?? {};

  if (tool.startsWith("mcp__jobtracker__")) {
    const name = tool.slice("mcp__jobtracker__".length);
    if (name === "finish_application") return decideFinish(input, ctx);
    if (name === "get_security_code") {
      const { requested_at: _guess, ...rest } = input;
      if (!ctx.queued?.(Number(input.job_id))) return { act: "deny", message: "That job isn't in the person's application queue." };
      // JobTracker saw when Submit was pressed; Claude can only guess.
      const requested_at = ctx.pressedAt?.(Number(input.job_id));
      return { act: "allow", input: requested_at ? { ...rest, requested_at } : rest };
    }
    if (QUEUE_TOOLS.includes(tool) || /^(list|get)_/.test(name)) return { act: "allow" };
    if (name === "save_application_answers") {
      return {
        act: "ask", title: "Save these to your standard answers?", detail: answersText(input, ctx), allowLabel: "Save", denyLabel: "Don't save", answers: answerChoices(input, ctx),
        refusal: "The person doesn't want any of these saved. Carry on without it, and don't offer them again.",
      };
    }
    if (name === "update_application_answers" && ctx.answerChanges) {
      try {
        // Shown from the file itself, and always for this person's own file.
        return {
          act: "ask", title: "Make these changes to your standard answers?", detail: ctx.answerChanges(input.changes), input: { ...input, person: ctx.person }, allowLabel: "Make these changes",
          refusal: "The person turned these changes down. Leave those answers as they are, don't propose the same again unless they ask, and carry on with the rest of the review.",
        };
      } catch (err) {
        return { act: "deny", message: `Not possible, so the person wasn't asked: ${(err as Error).message}` };
      }
    }
    if (name === "report_issue") {
      const report: Report = { type: input.type === "feature" ? "feature" : "bug", title: String(input.title ?? "").trim(), details: String(input.details ?? "").trim() };
      if (!report.title || !report.details) return { act: "deny", message: "Give the report a title and details." };
      return {
        act: "ask", title: "Send this report to JobTracker's developers?", detail: `${report.title}\n\n${report.details}`, report, allowLabel: "Send", denyLabel: "Don't send",
        refusal: "The person decided not to send this report. Carry on without it, and don't offer it again.",
      };
    }
    // It only fills in what postings say, for the person this conversation is for.
    if (name === "summarize_jobs") return { act: "allow", input: { ...input, person: ctx.person ?? input.person } };
    // The recruiter flag is what keeps a job from being applied to, so only the person changes it.
    if (name === "update_job" && input.via_recruiter === undefined && input.person === undefined && input.person_id === undefined && ctx.queued?.(Number(input.id))) return { act: "allow" };
    return { act: "ask", title: `Let Claude ${name.replace(/_/g, " ")} in JobTracker?`, detail: plain(input), allowLabel: "Allow" };
  }
  if (tool === "ToolSearch") return { act: "allow" };
  if (tool === "Read") {
    if (fileAllowed(input.file_path, ctx.files)) return { act: "allow" };
    return { act: "ask", title: "Let Claude read this file?", detail: String(input.file_path ?? ""), allowLabel: "Allow" };
  }
  if (!tool.startsWith(CHROME)) return { act: "ask", title: `Let Claude use ${tool}?`, detail: pretty(input), allowLabel: "Allow" };

  const actions = actionsOf(tool, input);
  if (!actions.length) return { act: "ask", title: "Let Claude do this in Chrome?", detail: pretty(input), allowLabel: "Allow" };
  const unknown = actions.find((a) => !TAB_TOOLS.has(a.name) && !PAGE_TOOLS.has(a.name) && a.name !== CODE);
  if (unknown) return { act: "ask", title: `Let Claude use ${unknown.name.replace(/_/g, " ")} in Chrome?`, detail: pretty(unknown.input), allowLabel: "Allow" };
  const code = actions.filter((a) => a.name === CODE).map((a) => String(a.input.text ?? ""));
  if (code.length) {
    const allowed = ctx.pageCode?.();
    if (allowed === undefined) {
      return {
        act: "ask", pageCode: true, title: "Let Claude run code it writes on application pages?",
        detail: "Some forms can't be read or filled in reliably without it. The code runs in the page, where you are signed in. JobTracker asks this once and remembers your answer. You can change it in Settings → Applying.",
        allowLabel: "Always allow", denyLabel: "Never allow",
      };
    }
    if (!allowed) return { act: "deny", message: "The person doesn't let Claude run code on pages. Use the other browser tools, and don't try code again." };
    if (code.some((c) => /password/i.test(c) && /\.value\s*=[^=]|setAttribute|execCommand/.test(c))) return { act: "deny", message: NO_PASSWORDS };
  }
  const typesPassword = actions.some((a) =>
    (a.name === "form_input" || (a.name === "computer" && a.input.action === "type")) && PASSWORD.test(`${labelOf(a, ctx)} ${a.input.action_summary ?? ""}`));
  if (typesPassword) return { act: "deny", message: NO_PASSWORDS };

  const files = actions.filter((a) => a.name === "file_upload").flatMap((a) => (Array.isArray(a.input.paths) ? a.input.paths : [a.input.paths]));
  const outside = files.filter((f) => !fileAllowed(f, ctx.files));
  if (outside.length) return { act: "ask", title: "Let Claude attach this file?", detail: outside.join("\n"), allowLabel: "Attach" };

  const wait = ctx.submitRefusal?.(submittedTabs(tool, input, ctx));
  if (wait) return { act: "deny", message: wait };
  const submit = actions.find((a) => submits(a, ctx) && !ctx.maySubmit?.(a.input.tabId));
  if (submit) {
    return {
      act: "ask",
      title: "Claude wants to press Submit",
      detail: submit.name === "computer" ? [labelOf(submit, ctx) && `Button: ${labelOf(submit, ctx)}`, submit.input.action_summary].filter(Boolean).join("\n") : "It wrote code that looks like it submits the form.",
      allowLabel: "Let Claude submit",
      refusal: "The person hasn't approved submitting this application. Leave the form open, record it as ready, and carry on.",
    };
  }

  // The sites this touches: the one Claude Code says it acts on, and any it opens.
  const hosts = new Set<string>();
  for (const s of request.permission_suggestions ?? []) for (const r of s?.rules ?? []) if (r?.toolName === "ClaudeInChromeDomain") hosts.add(String(r.ruleContent ?? "").toLowerCase());
  for (const a of actions) if (a.name === "navigate" && !/^(back|forward)$/i.test(String(a.input.url ?? ""))) hosts.add(hostOf(a.input.url) || String(a.input.url ?? ""));
  const fresh = [...hosts].filter((h) => h && !siteAllowed(h, ctx.sites));
  if (fresh.length) return { act: "ask", title: `Let Claude use ${fresh.join(" and ")}?`, detail: "It isn't the site of a job in your queue.", allowLabel: "Allow this site", sites: fresh };
  return { act: "allow" };
}

/** Remembers what page elements are called, from the text of a page read ('button "Submit" [ref_9]'). */
export function learnLabels(text: string, tabId: unknown, labels: Map<string, string>) {
  for (const m of text.matchAll(/^\s*(?:- )?[\w-]+ "([^"\n]*)"[^\n]*?\[(ref_\d+)\]/gm)) labels.set(`${tabId}:${m[2]}`, m[1]!);
}

const pretty = (v: unknown) => JSON.stringify(v, null, 2).slice(0, 2000);

/** A tool's input as "field: value" lines. */
const plain = (input: any) =>
  Object.entries(input ?? {}).map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "object" ? JSON.stringify(v) : v}`).join("\n").slice(0, 2000);

function answersText(input: any, ctx: PolicyContext): string {
  const list = Array.isArray(input?.answers) ? input.answers : [];
  const lines = list.map((a: any) => `${a.question ?? "?"}\n→ ${a.answer ?? ""}${a.replaces ? `\nReplaces: ${a.replaces} → ${ctx.savedAnswer?.(a.replaces) ?? "(not found)"}` : ""}`);
  return lines.length ? lines.join("\n\n") : pretty(input);
}

/** The answers for the person to pick from and reword; undefined when they aren't what the tool takes, which leaves a plain yes or no. */
function answerChoices(input: any, ctx: PolicyContext): AnswerChoice[] | undefined {
  const list: any[] = Array.isArray(input?.answers) ? input.answers : [];
  if (!list.length || list.some((a) => typeof a?.question !== "string" || typeof a.answer !== "string" || !["string", "undefined"].includes(typeof a.replaces))) return undefined;
  return list.map((a) => ({
    question: a.question, answer: a.answer, keep: true,
    ...(typeof a.section === "string" ? { section: a.section } : {}),
    ...(a.replaces?.trim() ? { replaces: { question: a.replaces, answer: ctx.savedAnswer?.(a.replaces) ?? null } } : {}),
  }));
}

/** The tool's input with only the answers the person kept, as they reworded them; null when none are left. */
export function keptAnswers(input: any, choices: AnswerChoice[]): any {
  const answers = choices.flatMap((c, i) => (c.keep && c.answer.trim() ? [{ ...input.answers[i], answer: c.answer.trim() }] : []));
  return answers.length ? { ...input, answers } : null;
}

/** Refuses to call a form ready with a salary outside the posted range, until the person agrees. */
function decideFinish(input: any, ctx: PolicyContext): Decision {
  const { salary_outside_range_confirmed: _claimed, ...rest } = input;
  if (input.result !== "ready" || typeof input.proposed_salary !== "number") return { act: "allow", input: rest };
  const ranges = [ctx.salary?.(Number(input.job_id)), parseSalary(input.posted_salary)].filter((r) => r != null);
  const problems = salaryProblems([input.proposed_salary], ranges);
  const agreed = { ...rest, salary_outside_range_confirmed: true };
  const keys = problems.map((p) => `${input.job_id}:${p}`);
  if (keys.every((k) => ctx.salaryOk.has(k))) return { act: "allow", input: problems.length ? agreed : rest };
  return {
    act: "ask", warning: true, input: agreed, salaryKeys: keys,
    title: `#${input.job_id}: the salary is outside the posted range`,
    detail: `${problems.join("\n")}\nThe form has this amount now. Don't submit it unless you want to ask for that.`,
    allowLabel: `Keep ${dollars(input.proposed_salary)}`,
    refusal: `The person did not agree to this salary. ${problems.join(" ")} Clear it on the form, ask them with AskUserQuestion which salary to use, stating the posted range, and record the job as needs_you.`,
  };
}

const OUTCOMES: Record<string, string> = { ready: "is ready to submit", applied: "is recorded as applied", closed: "is no longer available", skipped: "was skipped", limit_reached: "can't be sent yet: you have as many applications open there as the company allows" };

/**
 * What the panel says about a recorded result: for a filled-in form, only the decisions Claude made
 * for the person (the note). A job that needs the person says nothing, since its question follows.
 */
export function outcomeLine(input: any): string {
  const note = String(input?.note ?? "").trim();
  const outcome = OUTCOMES[input?.result];
  if (!outcome || (input.result === "ready" && !note)) return "";
  return `**#${input.job_id} ${outcome}.**${note ? ` ${note}` : ""}`;
}
