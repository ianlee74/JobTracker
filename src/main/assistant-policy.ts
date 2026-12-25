import path from "node:path";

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
}

export type Decision =
  | { act: "allow" }
  | { act: "deny"; message: string }
  | { act: "ask"; title: string; detail: string; allowLabel: string; sites?: string[]; refusal?: string };

/** JobTracker tools that never need asking; also given to Claude Code as its allow list. */
export const QUEUE_TOOLS = ["next_application", "finish_application", "get_application_profile", "get_job"].map((t) => `mcp__jobtracker__${t}`);

const CHROME = "mcp__claude-in-chrome__";
const TAB_TOOLS = new Set(["tabs_context_mcp", "tabs_create_mcp", "tabs_close_mcp", "resize_window", "list_connected_browsers"]);
const PAGE_TOOLS = new Set(["navigate", "computer", "find", "form_input", "get_page_text", "read_page", "file_upload", "upload_image", "read_console_messages"]);
const CLICKS = new Set(["left_click", "double_click", "triple_click", "key"]);

const SUBMIT = /\bsubmit(s|ting)?\b|\bsends? (in )?(my |the |your |this )?application\b|\b(finish|complet|finali[sz])e?(s|es|ing)? (and send )?(my |the |your |this )?application\b/i;
const NOT_SUBMIT = /\b(without|not|before|don't|doesn't|never) submit/i;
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

/** `request` is Claude Code's can_use_tool request. */
export function decide(request: any, ctx: PolicyContext): Decision {
  const tool = String(request?.tool_name ?? "");
  const input = request?.input ?? {};

  if (tool.startsWith("mcp__jobtracker__")) {
    const name = tool.slice("mcp__jobtracker__".length);
    if (QUEUE_TOOLS.includes(tool) || /^(list|get)_/.test(name)) return { act: "allow" };
    if (name === "save_application_answers") return { act: "ask", title: "Save these to your standard answers?", detail: answersText(input), allowLabel: "Save" };
    return { act: "ask", title: `Let Claude use JobTracker's ${name.replace(/_/g, " ")}?`, detail: pretty(input), allowLabel: "Allow" };
  }
  if (tool === "ToolSearch") return { act: "allow" };
  if (tool === "Read") {
    if (fileAllowed(input.file_path, ctx.files)) return { act: "allow" };
    return { act: "ask", title: "Let Claude read this file?", detail: String(input.file_path ?? ""), allowLabel: "Allow" };
  }
  if (!tool.startsWith(CHROME)) return { act: "ask", title: `Let Claude use ${tool}?`, detail: pretty(input), allowLabel: "Allow" };

  const actions = actionsOf(tool, input);
  if (!actions.length) return { act: "ask", title: "Let Claude do this in Chrome?", detail: pretty(input), allowLabel: "Allow" };
  const unknown = actions.find((a) => !TAB_TOOLS.has(a.name) && !PAGE_TOOLS.has(a.name));
  if (unknown) {
    const script = unknown.name === "javascript_tool";
    return { act: "ask", title: script ? "Let Claude run this code on the page?" : `Let Claude use ${unknown.name.replace(/_/g, " ")} in Chrome?`, detail: script ? String(unknown.input.text ?? "") : pretty(unknown.input), allowLabel: "Allow" };
  }
  const typesPassword = actions.some((a) =>
    (a.name === "form_input" || (a.name === "computer" && a.input.action === "type")) && /\bpass(word|code|phrase)\b/i.test(`${labelOf(a, ctx)} ${a.input.action_summary ?? ""}`));
  if (typesPassword) return { act: "deny", message: "JobTracker never lets Claude type passwords. Record the job as needs_you so the person can sign in." };

  const files = actions.filter((a) => a.name === "file_upload").flatMap((a) => (Array.isArray(a.input.paths) ? a.input.paths : [a.input.paths]));
  const outside = files.filter((f) => !fileAllowed(f, ctx.files));
  if (outside.length) return { act: "ask", title: "Let Claude attach this file?", detail: outside.join("\n"), allowLabel: "Attach" };

  const submit = actions.find((a) => a.name === "computer" && CLICKS.has(a.input.action) && (isSubmit(String(a.input.action_summary ?? "")) || isSubmit(labelOf(a, ctx))));
  if (submit) {
    return {
      act: "ask",
      title: "Claude wants to press Submit",
      detail: [labelOf(submit, ctx) && `Button: ${labelOf(submit, ctx)}`, submit.input.action_summary].filter(Boolean).join("\n"),
      allowLabel: "Let Claude submit",
      refusal: "The person submits applications themselves. Leave the form open, record it as ready, and carry on.",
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

function answersText(input: any): string {
  const list = Array.isArray(input?.answers) ? input.answers : [];
  const lines = list.map((a: any) => `${a.question ?? "?"}\n→ ${a.answer ?? ""}`);
  return lines.length ? lines.join("\n\n") : pretty(input);
}

const STEPS: Record<string, string> = {
  tabs_context_mcp: "Looking at the open tabs", tabs_create_mcp: "Opening a tab", tabs_close_mcp: "Closing a tab", computer: "Working on the page",
  find: "Looking for a field", form_input: "Filling in a field", get_page_text: "Reading the page", read_page: "Reading the page", file_upload: "Attaching a file",
  next_application: "Taking the next job", finish_application: "Recording the result", get_application_profile: "Reading your answers", ToolSearch: "",
};

/** One short line per action for the panel, or none for the ones not worth showing. */
export function stepLines(tool: string, input: any): string[] {
  return actionsOf(tool.replace("mcp__jobtracker__", ""), input).map(({ name, input: i }) => {
    if (typeof i.action_summary === "string" && i.action_summary) return i.action_summary;
    if (name === "navigate") return `Opening ${hostOf(i.url) || i.url}`;
    if (name === "file_upload") return `Attaching ${[i.paths].flat().map((p: any) => path.basename(String(p))).join(", ")}`;
    if (name === "finish_application") return `Recording job #${i.job_id} as ${String(i.result ?? "").replace("_", " ")}`;
    if (name === "computer" && ["screenshot", "zoom", "scroll", "scroll_to", "wait"].includes(i.action)) return "Looking at the page";
    return STEPS[name] ?? name.replace(/_/g, " ");
  }).filter(Boolean);
}
