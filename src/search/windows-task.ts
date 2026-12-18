import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Schedule } from "../core/search.js";

/**
 * The per-person Windows scheduled task `JobTracker\Search-<id>` that runs a search while the app
 * is closed. Registered from XML, because plain schtasks flags can't set StartWhenAvailable,
 * MultipleInstancesPolicy or ExecutionTimeLimit. Runs only while the user is logged on
 * (InteractiveToken): the subscription CLIs need the user's sign-in.
 */
export const taskName = (personId: number) => `JobTracker\\Search-${personId}`;

const DAY_TAGS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Quotes one argument for a Windows command line (CommandLineToArgvW rules). */
export function quoteArg(a: string): string {
  if (a && !/[\s"]/.test(a)) return a;
  return `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1")}"`;
}

export function taskXml(o: { personId: number; personName: string; schedule: Schedule; maxMinutes: number; command: string; args: string[]; userId: string; now?: Date }): string {
  const now = o.now ?? new Date();
  const ymd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const days = o.schedule.days.map((d) => `<${DAY_TAGS[d]} />`).join("");
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>${esc(`JobTracker: ${o.personName}'s job search. Change it in JobTracker → Settings → Job search.`)}</Description>
    <URI>\\${esc(taskName(o.personId))}</URI>
  </RegistrationInfo>
  <Triggers>
    <CalendarTrigger>
      <StartBoundary>${ymd}T${o.schedule.time}:00</StartBoundary>
      <Enabled>true</Enabled>
      <ScheduleByWeek>
        <DaysOfWeek>${days}</DaysOfWeek>
        <WeeksInterval>1</WeeksInterval>
      </ScheduleByWeek>
    </CalendarTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>${esc(o.userId)}</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <ExecutionTimeLimit>PT${o.maxMinutes + 10}M</ExecutionTimeLimit>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${esc(quoteArg(o.command))}</Command>
      <Arguments>${esc([...o.args, "--run-search", String(o.personId)].map(quoteArg).join(" "))}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

function schtasks(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile("schtasks.exe", args, { windowsHide: true, timeout: 30_000, encoding: "utf8" }, (err, stdout, stderr) => resolve({ ok: !err, out: `${stdout ?? ""}${stderr ?? ""}`.trim() }));
  });
}

export async function installTask(o: Omit<Parameters<typeof taskXml>[0], "userId">) {
  if (process.platform !== "win32") throw new Error("Windows tasks are only available on Windows.");
  const userId = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : String(process.env.USERNAME ?? os.userInfo().username);
  const file = path.join(os.tmpdir(), `jobtracker-task-${o.personId}.xml`);
  // Task Scheduler wants UTF-16 with a byte-order mark.
  fs.writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(taskXml({ ...o, userId }), "utf16le")]));
  try {
    const r = await schtasks(["/Create", "/TN", taskName(o.personId), "/XML", file, "/F"]);
    if (!r.ok) throw new Error(`Couldn't create the Windows task: ${r.out}`);
  } finally {
    fs.rmSync(file, { force: true });
  }
}

export async function removeTask(personId: number) {
  if (process.platform !== "win32") return;
  if (!(await taskExists(personId))) return;
  const r = await schtasks(["/Delete", "/TN", taskName(personId), "/F"]);
  if (!r.ok) throw new Error(`Couldn't remove the Windows task: ${r.out}`);
}

export async function taskExists(personId: number): Promise<boolean> {
  if (process.platform !== "win32") return false;
  return (await schtasks(["/Query", "/TN", taskName(personId)])).ok;
}
