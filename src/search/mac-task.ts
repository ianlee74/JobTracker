import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Schedule } from "../core/search.js";

/**
 * The per-person macOS launch agent `com.ianlee74.jobtracker.search-<id>` that runs a search while
 * the app is closed: a plist in ~/Library/LaunchAgents, loaded into the user's GUI session (the
 * subscription CLIs need the user's sign-in). launchd runs a time missed while the Mac slept once
 * it wakes; one missed while it was off is left to the app's catch-up. The run's own time limit
 * stops it, as launchd has none.
 */
export const agentLabel = (personId: number) => `com.ianlee74.jobtracker.search-${personId}`;

export const agentFile = (personId: number, home = os.homedir()) => path.join(home, "Library", "LaunchAgents", `${agentLabel(personId)}.plist`);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function agentPlist(o: { personId: number; schedule: Schedule; command: string; args: string[] }): string {
  const [hour, minute] = o.schedule.time.split(":").map(Number);
  // Schedule days are Monday = 1 … Sunday = 7; launchd's Weekday is Sunday = 0 … Saturday = 6.
  const times = o.schedule.days
    .map((d) => `    <dict>
      <key>Weekday</key><integer>${d % 7}</integer>
      <key>Hour</key><integer>${hour}</integer>
      <key>Minute</key><integer>${minute}</integer>
    </dict>`)
    .join("\n");
  const args = [o.command, ...o.args, "--run-search", String(o.personId)].map((a) => `    <string>${esc(a)}</string>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${esc(agentLabel(o.personId))}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>StartCalendarInterval</key>
  <array>
${times}
  </array>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`;
}

function launchctl(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile("/bin/launchctl", args, { timeout: 30_000, encoding: "utf8" }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout ?? ""}${stderr ?? ""}`.trim() }));
  });
}

const domain = () => `gui/${os.userInfo().uid}`;

export async function installAgent(o: Parameters<typeof agentPlist>[0]) {
  if (process.platform !== "darwin") throw new Error("Launch agents are only available on macOS.");
  const file = agentFile(o.personId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, agentPlist(o));
  // Reload, so a changed schedule takes effect; bootout fails harmlessly when it wasn't loaded.
  await launchctl(["bootout", `${domain()}/${agentLabel(o.personId)}`]);
  // bootstrap can fail for a moment while the old job is still being torn down.
  let r = await launchctl(["bootstrap", domain(), file]);
  for (let i = 0; !r.ok && i < 5; i++) {
    await new Promise((done) => setTimeout(done, 500));
    r = await launchctl(["bootstrap", domain(), file]);
  }
  if (!r.ok) throw new Error(`Couldn't load the macOS launch agent: ${r.out}`);
}

export async function removeAgent(personId: number) {
  if (process.platform !== "darwin") return;
  const file = agentFile(personId);
  if (!fs.existsSync(file)) return;
  await launchctl(["bootout", `${domain()}/${agentLabel(personId)}`]);
  fs.rmSync(file, { force: true });
}
