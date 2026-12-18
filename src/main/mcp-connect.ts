import { app } from "electron";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { findClaude, resolveEnv, userPath } from "../providers/programs.js";

/**
 * Settings → MCP connections: registers `JobTracker.exe --mcp` with Claude Desktop and Claude
 * Code, and gives the config for other clients. Every write keeps the rest of the client's
 * config and leaves a .bak copy.
 */
export function mcpCommand(): { command: string; args: string[] } {
  // An installed app's executable path stays the same across updates (per-user install).
  return app.isPackaged ? { command: process.execPath, args: ["--mcp"] } : { command: process.execPath, args: [app.getAppPath(), "--mcp"] };
}

function desktopConfigFile(): string {
  return path.join(process.env.APPDATA ?? path.join(app.getPath("home"), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
}

function sameCommand(entry: any, want: { command: string; args: string[] }): boolean {
  return (
    !!entry &&
    String(entry.command ?? "").toLowerCase() === want.command.toLowerCase() &&
    JSON.stringify((entry.args ?? []).map((a: string) => a.toLowerCase())) === JSON.stringify(want.args.map((a) => a.toLowerCase()))
  );
}

function run(file: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 30_000, windowsHide: true, encoding: "utf8", env: resolveEnv() }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: `${stdout ?? ""}${stderr ?? ""}`.trim() }),
    );
  });
}

export async function mcpStatus() {
  const want = mcpCommand();
  const file = desktopConfigFile();
  let desktop: { file: string; exists: boolean; entry: unknown; current: boolean; error?: string } = { file, exists: false, entry: null, current: false };
  if (fs.existsSync(file)) {
    try {
      const entry = JSON.parse(fs.readFileSync(file, "utf8"))?.mcpServers?.jobtracker ?? null;
      desktop = { file, exists: true, entry, current: sameCommand(entry, want) };
    } catch (err) {
      desktop = { file, exists: true, entry: null, current: false, error: `Its config isn't valid JSON: ${err.message}` };
    }
  }
  await userPath();
  const [claude] = findClaude(resolveEnv());
  const got = await run(claude!, ["mcp", "get", "jobtracker"]);
  const found = (await run(claude!, ["--version"])).ok;
  const code = {
    available: found,
    configured: got.ok,
    current: got.ok && got.out.toLowerCase().includes(want.command.toLowerCase()),
    command: `claude mcp add --scope user jobtracker -- "${want.command}" ${want.args.map((a) => `"${a}"`).join(" ")}`,
  };
  return {
    command: want.command,
    args: want.args,
    json: JSON.stringify({ mcpServers: { jobtracker: want } }, null, 2),
    desktop,
    code,
  };
}

/** What Connect Claude Desktop would write, for the confirmation step. */
export function desktopPreview() {
  const want = mcpCommand();
  const file = desktopConfigFile();
  let before: any = {};
  if (fs.existsSync(file)) before = JSON.parse(fs.readFileSync(file, "utf8"));
  const after = { ...before, mcpServers: { ...(before.mcpServers ?? {}), jobtracker: want } };
  return { file, before: before.mcpServers?.jobtracker ?? null, after: want, text: JSON.stringify(after, null, 2) };
}

export async function connectDesktop() {
  const { file, text } = desktopPreview(); // throws on invalid JSON, so nothing is written
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.writeFileSync(file, text + "\n");
  return { ok: true, file, note: "Restart Claude Desktop to load the change." };
}

export async function connectCode() {
  const want = mcpCommand();
  await userPath();
  const [claude] = findClaude(resolveEnv());
  // Replace an older registration (e.g. the old `node server/mcp-server.js` one).
  await run(claude!, ["mcp", "remove", "--scope", "user", "jobtracker"]);
  const r = await run(claude!, ["mcp", "add", "--scope", "user", "jobtracker", "--", want.command, ...want.args]);
  if (!r.ok) throw new Error(r.out || "claude mcp add failed");
  return { ok: true, note: r.out };
}
