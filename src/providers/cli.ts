import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Runs a CLI with an argument array (never a shell), the prompt on stdin. */
export function execCli(
  file: string,
  args: string[],
  input: string,
  o: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number },
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(file, args, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, maxBuffer: 64 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      const x = err as (NodeJS.ErrnoException & { code?: number | string }) | null;
      resolve({ code: x ? (typeof x.code === "number" ? x.code : x.code === "ENOENT" ? 127 : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}

/** An empty folder to run CLIs in, so no project's CLAUDE.md or AGENTS.md is picked up. */
export function neutralDir(): string {
  const d = path.join(os.tmpdir(), "jobtracker-ai");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/**
 * The environment for a subscription CLI: API keys and tokens removed, so they can't switch the
 * billing. CLAUDE_CODE_OAUTH_TOKEN goes too: it may belong to another account than the saved
 * sign-in, and Claude in Chrome doesn't work with it, so everything uses the saved sign-in.
 */
export function subscriptionEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const e = { ...env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CODEX_API_KEY", "OPENAI_API_KEY", "CODEX_ACCESS_TOKEN", "ELECTRON_RUN_AS_NODE", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"]) delete e[k];
  return e;
}

/** "resets 3pm (America/Chicago)" style text → a short phrase for messages, if present. */
export function resetPhrase(text: string): string {
  const m = /resets?\s+(?:at\s+)?([^.\n|]{3,40})/i.exec(text);
  return m ? `; resets ${m[1]!.trim()}` : "";
}
