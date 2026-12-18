import { detectCodex, installText, programInfo, resolveEnv, userPath } from "./programs.js";
import { execCli, neutralDir, resetPhrase, subscriptionEnv } from "./cli.js";
import { blocksAsText, webNote } from "./text.js";
import { ProviderError, type GenerateRequest, type Provider } from "./types.js";
import fs from "node:fs";
import path from "node:path";

/**
 * ChatGPT subscription: the Codex CLI (`codex exec`) with its ChatGPT sign-in. The user's
 * config.toml is ignored, the sandbox is read-only, and nothing prompts.
 */
const USAGE_LIMIT_TEXT = /hit your usage limit|usage limit|quota exceeded|out of credits|spend cap|rate limit/i;
const SIGNED_OUT_TEXT = /not logged in|codex login|refresh token|unauthorized|invalid[_ ]api[_ ]key|\b401\b/i;
const FILE_STORE = ["-c", 'cli_auth_credentials_store="file"'];
const TIMEOUT_MS = 30 * 60_000;

function classify(text: string): ProviderError | null {
  if (USAGE_LIMIT_TEXT.test(text)) return new ProviderError("usage_limit", `Your ChatGPT subscription hit its Codex usage limit${resetPhrase(text)}.`);
  if (SIGNED_OUT_TEXT.test(text)) return new ProviderError("signed_out", "Codex isn't signed in. Run `codex login` in a terminal.");
  return null;
}

async function setup() {
  await userPath();
  const e = subscriptionEnv(resolveEnv());
  const found = await detectCodex(undefined, e);
  return { e, file: found.file, version: found.version };
}

/** A TOML string literal. */
const toml = (s: string) => JSON.stringify(s);

export const codex: Provider = {
  id: "codex",
  title: "ChatGPT subscription",
  defaultModel: "",

  async status() {
    const info = programInfo("codex");
    const { e, file, version } = await setup();
    if (!version) return { ready: false, detail: "Codex isn't installed.", installSteps: info.installSteps, installUrl: info.installUrl };
    const r = await execCli(file, [...FILE_STORE, "login", "status"], "", { env: e, cwd: neutralDir(), timeoutMs: 30_000 });
    const text = `${r.stderr}\n${r.stdout}`.trim();
    if (r.code === 0 && /chatgpt/i.test(text) && !/not logged in/i.test(text)) return { ready: true, detail: "Signed in with ChatGPT." };
    if (r.code === 0 && /api key/i.test(text)) return { ready: false, detail: "Codex is signed in with an API key, not ChatGPT. Run `codex login`." };
    return { ready: false, detail: "Codex isn't signed in. Run `codex login` in a terminal." };
  },

  async models() {
    return [];
  },

  async generate(req: GenerateRequest, model: string) {
    const { e, file, version } = await setup();
    if (!version) throw new ProviderError("not_ready", `Codex isn't installed. ${installText("codex")}`);
    const dir = fs.mkdtempSync(path.join(neutralDir(), "gen-"));
    try {
      const args = [
        "exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral",
        "-C", dir, "-s", "read-only", ...FILE_STORE,
        "-c", 'approval_policy="never"',
        "-c", `web_search=${toml(req.web === "none" ? "disabled" : "live")}`,
        ...(model ? ["-m", model] : []),
        "-",
      ];
      // Instructions go on stdin with the content: they can outgrow a Windows command line.
      const prompt = [
        "<instructions>",
        req.system + webNote(req.web),
        "Don't run commands or edit files; answer with the requested text only.",
        "</instructions>",
        "",
        await blocksAsText(req.blocks),
        "",
        "---",
        "",
        req.instruction,
      ].join("\n");
      const r = await execCli(file, args, prompt, { env: e, cwd: dir, timeoutMs: TIMEOUT_MS });
      let answer = "";
      let error = "";
      for (const line of r.stdout.split(/\r?\n/)) {
        if (!line.startsWith("{")) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.type === "item.completed" && ev.item?.type === "agent_message" && typeof ev.item.text === "string") answer = ev.item.text;
          if (ev.type === "error" || ev.type === "turn.failed") error = String(ev.message ?? ev.error?.message ?? "");
        } catch {}
      }
      if (!answer.trim()) {
        const why = [error, r.stderr].filter(Boolean).join("\n").trim();
        throw classify(why) ?? new Error(`Codex gave no answer (exit ${r.code}): ${why.slice(0, 300)}`);
      }
      return { text: answer.trim(), model: model || "Codex default" };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
};

/** A job search run: JSONL events, JobTracker's MCP server for the run, live web search. */
export async function codexRun(req: import("./types.js").RunRequest, model: string) {
  const { runCli, toolLine } = await import("./agent-cli.js");
  const { e, file, version } = await setup();
  if (!version) throw new ProviderError("not_ready", `Codex isn't installed. ${installText("codex")}`);
  const dir = fs.mkdtempSync(path.join(neutralDir(), "run-"));
  try {
    const envTable = Object.entries(req.mcp.env).map(([k, v]) => `${toml(k)}=${toml(v)}`).join(",");
    const args = [
      "exec", "--json", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral",
      "-C", dir, "-s", "read-only", ...FILE_STORE,
      "-c", 'approval_policy="never"',
      "-c", 'web_search="live"',
      "-c", `mcp_servers.jobtracker={command=${toml(req.mcp.command)},args=[${req.mcp.args.map(toml).join(",")}],env={${envTable}},required=true,default_tools_approval_mode="approve",tool_timeout_sec=600,startup_timeout_sec=60}`,
      ...(model ? ["-m", model] : []),
      "-",
    ];
    const prompt = ["<instructions>", req.system, "Don't run shell commands or edit files: use the JobTracker tools and web search.", "</instructions>", "", req.prompt].join("\n");
    let answer = "";
    let error = "";
    const r = await runCli(file, args, prompt, {
      env: e,
      cwd: dir,
      transcriptPath: req.transcriptPath,
      signal: req.signal,
      onLine: (ev) => {
        const it = ev.item;
        if (ev.type === "item.completed" && it?.type === "agent_message" && typeof it.text === "string") answer = it.text;
        if (ev.type === "item.started" && it?.type === "mcp_tool_call") req.onProgress?.(toolLine(String(it.tool ?? "")));
        if (ev.type === "item.started" && it?.type === "web_search") req.onProgress?.("Searching the web…");
        if (ev.type === "error" || ev.type === "turn.failed") error = String(ev.message ?? ev.error?.message ?? "");
      },
    });
    if (r.aborted) throw new Error("aborted");
    if (!answer.trim()) {
      const why = [error, r.stderr].filter(Boolean).join("\n").trim();
      throw classify(why) ?? new Error(`Codex finished without a report (exit ${r.code}): ${why.slice(0, 300)}`);
    }
    return { text: answer.trim(), model: model || "Codex default" };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
