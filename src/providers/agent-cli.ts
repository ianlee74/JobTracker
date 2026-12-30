import { spawn } from "node:child_process";
import fs from "node:fs";
import readline from "node:readline";

/**
 * Spawns an agent CLI for a run: JSONL on stdout goes to the transcript and to `onLine`; the
 * prompt goes in on stdin. Abort kills the whole process tree (the CLI starts MCP servers).
 */
export function runCli(
  file: string,
  args: string[],
  input: string,
  o: { env: NodeJS.ProcessEnv; cwd: string; transcriptPath: string; signal: AbortSignal; onLine: (ev: any) => void },
): Promise<{ code: number; stderr: string; aborted: boolean }> {
  return new Promise((resolve) => {
    const out = fs.createWriteStream(o.transcriptPath, { flags: "a" });
    // Elsewhere the CLI gets its own process group, so abort can stop the MCP servers it started.
    const child = spawn(file, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    let stderr = "";
    let aborted = false;
    const kill = () => {
      aborted = true;
      if (process.platform === "win32" && child.pid) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else if (child.pid) {
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {
          child.kill("SIGTERM");
        }
      }
    };
    if (o.signal.aborted) kill();
    o.signal.addEventListener("abort", kill, { once: true });
    readline.createInterface({ input: child.stdout! }).on("line", (line) => {
      out.write(line + "\n");
      if (!line.startsWith("{")) return;
      try {
        o.onLine(JSON.parse(line));
      } catch {}
    });
    child.stderr!.on("data", (d) => {
      stderr += String(d);
      if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
    });
    child.stdin!.on("error", () => {});
    child.stdin!.end(input);
    let done = false;
    const finish = (code: number) => {
      if (done) return;
      done = true;
      o.signal.removeEventListener("abort", kill);
      out.end();
      resolve({ code, stderr, aborted });
    };
    child.on("error", (err: NodeJS.ErrnoException) => {
      stderr += String(err.message);
      if (err.code === "ENOENT") finish(127);
    });
    child.on("close", (code) => finish(code ?? 1));
  });
}

/** A short progress line from a tool name. */
export function toolLine(name: string): string {
  const n = name.replace(/^mcp__jobtracker__/, "");
  if (/web_?search/i.test(n)) return "Searching the web…";
  if (/web_?fetch|fetch_url|read_web_page/i.test(n)) return "Reading a page…";
  if (n === "add_jobs") return "Adding jobs…";
  if (n === "update_company" || n === "add_company" || n === "research_company") return "Updating companies…";
  if (n.startsWith("list_") || n.startsWith("get_")) return "Reading the tracker…";
  return n;
}
