import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AssistantSession } from "../src/main/assistant-session.js";
import { claudeLogin, type LoginProgress } from "../src/providers/claude-login.js";
import { assistantBusy, assistantStatus } from "../src/renderer/bulk.js";

// Signing Claude Code in from the assistant's panel (providers/claude-login.ts), with a stand-in
// that prints what `claude auth login` does.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jt-login-"));
const fake = path.join(dir, "claude.mjs");
fs.writeFileSync(fake, `
if (process.argv.slice(2).join(" ") !== "auth login --claudeai") process.exit(9);
if (process.env.FAIL) { console.error("Login failed: no network"); process.exit(1); }
process.stdout.write("Opening browser to sign in…\\nIf the browser didn't open, visit:\\nhttps://claude.ai/oauth/auth");
setTimeout(() => process.stdout.write("orize?a=1\\nPaste code here if prompted > "), 100);
process.stdin.on("data", (d) => String(d) === "good#code\\n" ? process.exit(0) : console.error("That doesn't look like the full code."));
`);
const start = (env = {}, timeoutMs?: number) => {
  const seen: LoginProgress[] = [];
  const login = claudeLogin([process.execPath, fake], { ...process.env, ...env }, (p) => seen.push(p), timeoutMs);
  return { seen, login, until: (check: (p: LoginProgress) => unknown) => expect.poll(() => seen.some((p) => check(p)), { timeout: 10_000 }).toBe(true) };
};

test("the page's whole address is shown, a wrong code can be corrected, and a good one signs in", async () => {
  const { seen, login, until } = start();
  await until((p) => p.url);
  expect(seen[0]).toEqual({ url: "https://claude.ai/oauth/authorize?a=1" });
  login.code("half");
  await until((p) => p.error);
  expect(seen.at(-1)).toEqual({ url: "https://claude.ai/oauth/authorize?a=1", error: "That doesn't look like the full code." });
  login.code(" good#\ncode ");
  expect(seen.at(-1)!.error).toBeUndefined();
  expect(await login.done).toBe("");
});

test("cancelling is no error; a failure, a timeout and a missing program say what went wrong", async () => {
  const cancelled = start();
  await cancelled.until((p) => p.url);
  cancelled.login.cancel();
  expect(await cancelled.login.done).toBeNull();
  expect(await start({ FAIL: "1" }).login.done).toBe("Login failed: no network");
  expect(await start({}, 50).login.done).toContain("took too long");
  expect(await claudeLogin([path.join(dir, "missing.exe")], process.env, () => {}).done).toContain("couldn't start");
});

test("the panel's header tells of the sign-in, which is over once Claude starts again", () => {
  const s = new AssistantSession({} as any, () => {}, () => {});
  s.signIn({ status: "needed" });
  s.ended("");
  expect(assistantStatus(s.state)).toBe("Not signed in");
  s.signIn({ status: "waiting" });
  expect(assistantStatus(s.state)).toBe("Signing in…");
  s.restarting();
  expect(s.state).toMatchObject({ status: "starting", signIn: undefined });
});

test("the assistant looks busy only while Claude works, not while it waits on the person", () => {
  const working = { status: "working", pending: [] };
  expect(assistantBusy(working)).toBe(true);
  expect(assistantBusy({ ...working, status: "starting" })).toBe(true);
  for (const state of [null, { ...working, status: "idle" }, { ...working, status: "stopped" }, { ...working, paused: true },
    { ...working, pending: [{ id: 1 }] }, { ...working, signIn: { status: "needed" } }]) expect(assistantBusy(state)).toBe(false);
});
