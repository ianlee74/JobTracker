import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getPerson } from "../core/db.js";
import { documentsDir } from "../core/generate.js";
import { dataDir, homeDir } from "../core/paths.js";
import { queueCommand } from "../core/queue.js";
import { claudeSignIn } from "../providers/claude-code.js";
import { neutralDir, subscriptionEnv } from "../providers/cli.js";
import { findClaude, resolveEnv, userPath } from "../providers/programs.js";

/**
 * Starts the Claude Code session that works through a person's application queue, in its own
 * terminal window: the person answers its questions there. Like searches, it runs on their Claude
 * subscription (API keys removed) with this app's own MCP server, so nothing needs setting up.
 * It keeps their own Claude settings, since they are there to approve what it does.
 */

/** The tools it may use without asking. Browser actions follow the person's own permissions. */
const ALLOWED = ["next_application", "finish_application", "get_application_profile", "get_job"].map((t) => `mcp__jobtracker__${t}`).join(",");

/**
 * The subscription's own sign-in, without a CLAUDE_CODE_OAUTH_TOKEN the app may have inherited
 * (terminals inside the Claude desktop app set one): Claude in Chrome doesn't work with a token.
 */
export function chromeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { CLAUDE_CODE_OAUTH_TOKEN: _token, ...rest } = subscriptionEnv(env);
  return rest;
}

export function applyArgs(mcpFile: string, prompt: string): string[] {
  // --chrome comes last: the options before it take lists and would swallow the prompt.
  return ["--mcp-config", mcpFile, "--allowedTools", ALLOWED, "--chrome", prompt];
}

/**
 * The cmd.exe line that opens a console window running the program. Inside double quotes cmd
 * treats everything but " and % as text, so those two are replaced.
 */
export function windowsStartLine(file: string, args: string[], cwd: string): string {
  const quote = (s: string) => `"${s.replace(/"/g, "'").replace(/%/g, " percent ").replace(/[\r\n]+/g, " ")}"`;
  // Paths are quoted as they are: Windows doesn't allow " in them.
  return `start "JobTracker applications" /D "${cwd}" "${file}" ${args.map((a) => (path.win32.isAbsolute(a) ? `"${a}"` : quote(a))).join(" ")}`;
}

/** A macOS .command file: Terminal runs it in the login shell's environment, so it drops the keys itself. */
export function macScript(file: string, args: string[], cwd: string): string {
  const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return `#!/bin/bash\nunset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN\ncd ${quote(cwd)} || exit 1\nexec ${[file, ...args].map(quote).join(" ")}\n`;
}

export async function startApplySession(personId: number): Promise<void> {
  const person = getPerson(personId);
  if (!person) throw new Error("No such person");
  await userPath();
  const env = chromeEnv(resolveEnv());
  const status = await claudeSignIn(env);
  if (!status.ready) throw new Error(`Claude can't start on your subscription: ${status.detail}`);
  const [file] = findClaude(env);

  const self = JSON.parse(process.env.JOBTRACKER_SELF ?? "null") as { command: string; args: string[] } | null;
  if (!self) throw new Error("JOBTRACKER_SELF isn't set");
  const mcpFile = path.join(neutralDir(), `apply-${personId}.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({
    mcpServers: { jobtracker: { type: "stdio", command: self.command, args: [...self.args, "--mcp"], env: { JOBTRACKER_HOME: homeDir(), JOBTRACKER_DATA_DIR: dataDir() } } },
  }));
  // The folder holding the documents to attach, so Claude may read them.
  const cwd = path.resolve(documentsDir(person));
  fs.mkdirSync(cwd, { recursive: true });
  const args = applyArgs(mcpFile, queueCommand(personId));

  if (process.platform === "win32") {
    await run("cmd.exe", ["/d", "/s", "/c", `"${windowsStartLine(file!, args, cwd)}"`], env);
  } else if (process.platform === "darwin") {
    const script = path.join(neutralDir(), `apply-${personId}.command`);
    fs.writeFileSync(script, macScript(file!, args, cwd));
    fs.chmodSync(script, 0o700);
    await run("open", ["-a", "Terminal", script], env);
  } else {
    throw new Error("Starting Claude from here works on Windows and macOS. Copy the prompt into a Claude Code session instead.");
  }
}

function run(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true });
    child.on("error", reject);
    child.on("exit", (code) => (code ? reject(new Error(`Couldn't open a terminal window (exit ${code})`)) : resolve()));
  });
}
