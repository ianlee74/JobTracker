import { spawn } from "node:child_process";
import { neutralDir } from "./cli.js";

/** What the person sees while Claude Code signs in: the page it opened, and why a try or a code didn't work. */
export interface LoginProgress {
  url?: string;
  error?: string;
}

export interface ClaudeLogin {
  /** The code the sign-in page shows when it can't reach this computer by itself. */
  code: (text: string) => void;
  cancel: () => void;
  /** Ends when Claude Code does: "" when it signed in, else what went wrong; null when cancelled. */
  done: Promise<string | null>;
}

const TIMEOUT_MS = 15 * 60_000;
const lastLine = (text: string) => text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "").trim().split(/\r?\n/).pop()!.trim().slice(0, 300);

/**
 * Claude Code's own sign-in (`claude auth login`) without a terminal. It opens the page in the
 * default browser and waits there; it also prints the page's address and reads a code from stdin.
 * env must not hold a CLAUDE_CODE_OAUTH_TOKEN, or the sign-in it saves would not be the one checked.
 */
export function claudeLogin(command: string[], env: NodeJS.ProcessEnv, progress: (p: LoginProgress) => void, timeoutMs = TIMEOUT_MS): ClaudeLogin {
  const [file, ...pre] = command;
  const child = spawn(file!, [...pre, "auth", "login", "--claudeai"], { cwd: neutralDir(), env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let out = "";
  let err = "";
  let url = "";
  let cancelled = false;
  let late = false;
  child.stdin.on("error", () => {});
  child.stdout.on("data", (d) => {
    if (url) return;
    out += d;
    // Only a whole address: more of it may still be on its way.
    url = /https:\/\/\S+(?=\s)/.exec(out)?.[0] ?? "";
    if (url) progress({ url });
  });
  child.stderr.on("data", (d) => {
    err = (err + d).slice(-4000);
    const error = lastLine(err);
    if (error) progress({ url, error });
  });
  const timer = setTimeout(() => {
    late = true;
    child.kill();
  }, timeoutMs);
  const done = new Promise<string | null>((resolve) => {
    const finish = (result: string | null) => {
      clearTimeout(timer);
      resolve(cancelled ? null : result);
    };
    child.on("error", (e) => finish(`Claude Code couldn't start: ${e.message}`));
    child.on("close", (code) => finish(code === 0 ? "" : late ? "The sign-in took too long. Try again." : lastLine(err) || `Claude Code couldn't sign in (exit ${code}).`));
  });
  return {
    done,
    code: (text) => {
      err = "";
      progress({ url });
      // One line: anything after a line break would be read as another code.
      child.stdin.write(`${text.replace(/\s+/g, "")}\n`);
    },
    cancel: () => {
      cancelled = true;
      child.kill();
    },
  };
}
