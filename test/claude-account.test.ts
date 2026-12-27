import { beforeEach, expect, test, vi } from "vitest";

// The app-wide Claude sign-in (main/claude-account.ts), with Claude Code itself stood in for.
const fake = vi.hoisted(() => ({ ready: false, enabled: true, finish: (_: string | null) => {}, progress: (_: any) => {} }));
vi.mock("../src/core/config.js", () => ({ readConfig: () => ({ providers: [{ id: "claude-code", enabled: fake.enabled }] }) }));
vi.mock("../src/providers/index.js", () => ({ forgetStatus: () => {} }));
vi.mock("../src/providers/claude-code.js", () => ({
  claudeEnv: async () => ({}),
  claudeSignIn: async () => (fake.ready ? { ready: true, detail: "" } : { ready: false, signedOut: true, detail: "Still signed out." }),
  onClaudeAuth: () => {},
}));
vi.mock("../src/providers/claude-login.js", () => ({
  claudeLogin: (_c: any, _e: any, progress: any) => {
    fake.progress = progress;
    return { done: new Promise((r) => (fake.finish = r)), code: () => {}, cancel: () => fake.finish(null) };
  },
}));

let m: typeof import("../src/main/claude-account.js");
beforeEach(async () => {
  Object.assign(fake, { ready: false, enabled: true });
  vi.resetModules();
  m = await import("../src/main/claude-account.js");
});

test("signing in tells the ones waiting, and a sign-in that doesn't hold says why", async () => {
  const told: any[] = [];
  m.onSignIn((now, signedIn) => told.push([now?.status ?? null, signedIn]));
  m.authSeen(false, "check");
  await m.startSignIn();
  fake.progress({ url: "https://claude.ai/x" });
  expect(m.signInState()).toEqual({ status: "waiting", url: "https://claude.ai/x" });
  m.authSeen(true, "check"); // a check that ends meanwhile doesn't interrupt it
  expect(m.signInState()?.status).toBe("waiting");
  fake.finish("");
  await expect.poll(() => m.signInState()).toEqual({ status: "needed", error: "Still signed out." });
  await m.startSignIn();
  fake.ready = true;
  fake.finish("");
  await expect.poll(() => m.signInState()).toBeNull();
  expect(told.at(-1)).toEqual([null, true]);
});

test("cancelling goes back to asking", async () => {
  m.authSeen(false, "check");
  await m.startSignIn();
  m.cancelSignIn();
  expect(m.signInState()).toEqual({ status: "needed" });
});

test("a sign-in that Claude refused isn't cleared by a check that says it is fine, but is by a call that works", () => {
  m.authSeen(false, "call");
  m.authSeen(true, "check");
  expect(m.signInState()).toEqual({ status: "needed" });
  m.authSeen(true, "call");
  expect(m.signInState()).toBeNull();
});
