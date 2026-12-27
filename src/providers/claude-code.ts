import fs from "node:fs";
import path from "node:path";
import { findClaude, installText, programInfo, resolveEnv, userPath } from "./programs.js";
import { execCli, neutralDir, resetPhrase, subscriptionEnv } from "./cli.js";
import { blocksAsText, webNote } from "./text.js";
import { ProviderError, type GenerateRequest, type Provider, type ProviderStatus, type RunRequest } from "./types.js";

/**
 * Claude subscription: the Claude Code CLI (`claude -p`) with its own sign-in. Its settings,
 * hooks, plugins and MCP servers are not loaded (`--setting-sources ""`, `--strict-mcp-config`),
 * and nothing prompts (`dontAsk` with an allow list).
 */
const USAGE_LIMIT_TEXT = /usage limit|limit reached|out of extra usage|rate limit/i;
const SIGNED_OUT_TEXT = /not logged in|please run \/login|invalid api key|authentication_error|oauth token/i;
const TIMEOUT_MS = 30 * 60_000;

const SIGNED_OUT = "Claude Code isn't signed in. Choose Sign in to Claude in JobTracker's title bar.";

let authSeen: (ok: boolean, by: "check" | "call") => void = () => {};
/** Tells the app whether the sign-in works, from each check and each call (main/claude-account.ts). */
export function onClaudeAuth(fn: typeof authSeen) {
  authSeen = fn;
}

/** Runs one call to Claude and tells whether Claude took the sign-in. */
async function watched<T>(call: () => Promise<T>): Promise<T> {
  try {
    const r = await call();
    authSeen(true, "call");
    return r;
  } catch (err) {
    if (err instanceof ProviderError && err.code === "signed_out") authSeen(false, "call");
    throw err;
  }
}

export function classify(text: string, apiStatus?: number | null): ProviderError | null {
  if (apiStatus === 429 || USAGE_LIMIT_TEXT.test(text)) return new ProviderError("usage_limit", `Your Claude subscription hit its usage limit${resetPhrase(text)}.`);
  if (apiStatus === 401 || SIGNED_OUT_TEXT.test(text)) return new ProviderError("signed_out", SIGNED_OUT);
  if (apiStatus === 529 || /overloaded/i.test(text)) return new ProviderError("overloaded", `Claude is overloaded: ${text.slice(0, 200)}`);
  return null;
}

export async function claudeEnv() {
  await userPath();
  return subscriptionEnv(resolveEnv());
}

const notFound = () => new ProviderError("not_ready", `Claude Code isn't installed. ${installText("claude-code")}`);

/** Whether Claude Code is signed in to a subscription in this environment. */
export async function claudeSignIn(e: NodeJS.ProcessEnv): Promise<ProviderStatus> {
  const status = await readSignIn(e);
  if (status.ready || status.signedOut) authSeen(status.ready, "check");
  return status;
}

async function readSignIn(e: NodeJS.ProcessEnv): Promise<ProviderStatus> {
  const info = programInfo("claude-code");
  const [file] = findClaude(e);
  const r = await execCli(file!, ["auth", "status", "--json"], "", { env: e, cwd: neutralDir(), timeoutMs: 30_000 });
  if (r.code === 127) return { ready: false, detail: "Claude Code isn't installed.", installSteps: info.installSteps, installUrl: info.installUrl };
  try {
    const s = JSON.parse(r.stdout);
    if (s.loggedIn && s.authMethod !== "api_key") return { ready: true, detail: `Signed in${s.subscriptionType ? ` (Claude ${s.subscriptionType})` : ""}.` };
    if (s.loggedIn) return { ready: false, signedOut: true, detail: "Claude Code is signed in with an API key, not a subscription. Choose Sign in to Claude in JobTracker's title bar." };
    return { ready: false, signedOut: true, detail: SIGNED_OUT };
  } catch {
    // No answer, such as on a busy computer: that doesn't mean signed out.
    return { ready: false, detail: "Couldn't check whether Claude Code is signed in." };
  }
}

export const claudeCode: Provider = {
  id: "claude-code",
  title: "Claude subscription",
  defaultModel: "opus",

  async status() {
    return claudeSignIn(await claudeEnv());
  },

  async models() {
    return ["opus", "sonnet", "haiku"];
  },

  generate: (req: GenerateRequest, model: string) => watched(() => generateOnce(req, model)),
};

async function generateOnce(req: GenerateRequest, model: string) {
  const e = await claudeEnv();
  const [file] = findClaude(e);
  const dir = fs.mkdtempSync(path.join(neutralDir(), "gen-"));
  try {
    // The system prompt goes in a file: skill bodies can outgrow a Windows command line.
    const systemFile = path.join(dir, "system.md");
    fs.writeFileSync(systemFile, req.system + webNote(req.web));
    const tools = req.web === "search" ? "WebSearch,WebFetch" : req.web === "fetch" ? "WebFetch" : "";
    const args = [
      "-p",
      "--output-format", "json",
      "--system-prompt-file", systemFile,
      "--tools", tools,
      ...(tools ? ["--allowedTools", tools] : []),
      "--permission-mode", "dontAsk",
      "--setting-sources", "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--model", model,
    ];
    const prompt = `${await blocksAsText(req.blocks)}\n\n---\n\n${req.instruction}`;
    const r = await execCli(file!, args, prompt, { env: e, cwd: dir, timeoutMs: TIMEOUT_MS });
    if (r.code === 127) throw notFound();
    let out: any = null;
    try {
      out = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()!);
    } catch {}
    if (!out) throw classify(r.stderr + r.stdout) ?? new Error(`Claude Code failed (exit ${r.code}): ${(r.stderr || r.stdout).slice(0, 300)}`);
    if (out.is_error) throw classify(String(out.result ?? ""), out.api_error_status) ?? new Error(`Claude Code: ${String(out.result ?? out.subtype).slice(0, 300)}`);
    const text = String(out.result ?? "").trim();
    if (!text) throw new Error("Claude Code returned an empty response.");
    return { text, model: Object.keys(out.modelUsage ?? {})[0] ?? model };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A job search run: stream-json events, JobTracker's MCP server for the run, web tools. */
export const claudeCodeRun = (req: RunRequest, model: string) => watched(() => runOnce(req, model));

async function runOnce(req: RunRequest, model: string) {
  const { runCli, toolLine } = await import("./agent-cli.js");
  const e = await claudeEnv();
  const [file] = findClaude(e);
  const dir = fs.mkdtempSync(path.join(neutralDir(), "run-"));
  try {
    const systemFile = path.join(dir, "system.md");
    fs.writeFileSync(systemFile, req.system);
    const mcpFile = path.join(dir, "mcp.json");
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { jobtracker: { type: "stdio", command: req.mcp.command, args: req.mcp.args, env: req.mcp.env } } }));
    const args = [
      "-p",
      "--output-format", "stream-json", "--verbose",
      "--system-prompt-file", systemFile,
      "--mcp-config", mcpFile, "--strict-mcp-config",
      "--tools", "WebSearch,WebFetch",
      "--allowedTools", "WebSearch,WebFetch,mcp__jobtracker",
      "--permission-mode", "dontAsk",
      "--setting-sources", "",
      "--no-session-persistence",
      "--model", model,
    ];
    let result: any = null;
    const r = await runCli(file!, args, req.prompt, {
      // Claude Code saves MCP results over ~25k tokens to a file the run can't read; a long
      // job history needs more room.
      env: { ...e, MAX_MCP_OUTPUT_TOKENS: "100000" },
      cwd: dir,
      transcriptPath: req.transcriptPath,
      signal: req.signal,
      onLine: (ev) => {
        if (ev.type === "result") result = ev;
        if (ev.type === "assistant") for (const b of ev.message?.content ?? []) if (b.type === "tool_use") req.onProgress?.(toolLine(b.name));
      },
    });
    if (r.aborted) throw new Error("aborted");
    if (r.code === 127) throw notFound();
    if (!result) throw classify(r.stderr) ?? new Error(`Claude Code exited (${r.code}) without a result: ${r.stderr.slice(0, 300)}`);
    if (result.is_error) throw classify(String(result.result ?? ""), result.api_error_status) ?? new Error(`Claude Code: ${String(result.result ?? result.subtype).slice(0, 300)}`);
    return { text: String(result.result ?? "").trim(), model: Object.keys(result.modelUsage ?? {})[0] ?? model };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
