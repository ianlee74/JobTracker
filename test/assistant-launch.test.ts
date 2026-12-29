import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { subscriptionEnv } from "../src/providers/cli.js";
import { assistantArgs, carriesOn, clearRefusal, messageIntro, newIntro, readSaved, resumedIntro, startRequest, writeSaved } from "../src/main/assistant.js";

// How the app starts Claude Code for the assistant (main/assistant.ts).
test("only Claude Code's saved sign-in is used, so everything runs on one account", () => {
  expect(subscriptionEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" })).toEqual({ PATH: "p" });
});

test("the conversation says which jobs were picked, or which are being resumed", () => {
  const queue = [{ job_id: 9, status: "queued" }, { job_id: 5, status: "needs_you", note: "Colour?" }, { job_id: 4, status: "applied" }];
  expect(startRequest([9], queue)).toMatchObject({ shown: "Apply to #9", text: expect.stringContaining("#9") });
  // One of the same pick whose documents came later waits its turn, so it isn't taken by its number.
  const later = startRequest([9], queue, undefined, true);
  expect(later).toMatchObject({ shown: "Documents ready: apply to #9", text: expect.stringMatching(/finish that one first.*next_application, without a job_id/) });
  expect(later.text).not.toContain("just picked");
  expect(startRequest([], queue)).toMatchObject({ shown: "Resume #9, #5", text: expect.stringContaining("#5 (Colour?)") });
});

test("after a restart Claude is resumed by its session id, and told to use the tabs it has", () => {
  const args = assistantArgs("mcp.json", "system.md", "opus", "abc-1");
  expect(args[args.indexOf("--resume") + 1]).toBe("abc-1");
  expect(assistantArgs("mcp.json", "system.md", "opus")).not.toContain("--resume");
  expect(args).not.toContain("--no-session-persistence");

  const question: any = { id: "a:0", kind: "question", question: { header: "#5", question: "Colour?" } };
  const queue = [{ job_id: 5, status: "needs_you", note: "Colour?" }, { job_id: 6, status: "needs_you", note: "Size?" }];
  const { text } = startRequest([], queue, [question]);
  expect(text).toContain("#6 (Size?)");
  expect(text).toContain("in the tab it is in");
  expect(text).not.toMatch(/#5|can't see|open and fill in/);
  expect(resumedIntro([question])).toMatch(/tabs_context_mcp[^]*Never open that job in another tab[^]*no longer counts[^]*"Colour\?"/);
  expect(newIntro("Work")).toBe("Work");
  expect(newIntro("Work", true)).toContain("can't see its conversation or its tabs");
});

test("a conversation the person ended is only carried on for the forms it left open", () => {
  const saved = (paused: boolean): any => ({ sessionId: "s", paused });
  expect(carriesOn(null, [{ status: "ready" }])).toBe(false);
  expect(carriesOn(saved(true), [])).toBe(true);
  expect(carriesOn(saved(false), [{ status: "queued" }, { status: "applied" }])).toBe(false);
  expect(carriesOn(saved(false), [{ status: "ready" }])).toBe(true);
});

test("the saved conversation is read back, and a damaged file is none", () => {
  process.env.JOBTRACKER_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "jt-saved-"));
  const saved: any = { sessionId: "s-1", items: [], questions: [], ready: [5], paused: true, unasked: [], current: 0, tabJobs: [["7", 5]], sites: [], salaryOk: [], labels: [] };
  expect(readSaved(1)).toBeNull();
  writeSaved(1, saved);
  expect(readSaved(1)).toEqual(saved);
  fs.writeFileSync(path.join(process.env.JOBTRACKER_DATA_DIR, "assistant", "1.json"), '{"sessionId":"s-1"');
  expect(readSaved(1)).toBeNull();
});

test("it has no shell or file writing, and asks the app about everything else", () => {
  const args = assistantArgs("mcp.json", "system.md", "opus");
  const value = (name: string) => args[args.indexOf(name) + 1];
  expect(value("--tools")).toBe("AskUserQuestion,Read,ToolSearch");
  expect(value("--permission-prompt-tool")).toBe("stdio");
  expect(value("--allowedTools")).not.toMatch(/delete|update|save|chrome|finish/);
  expect(args).toContain("--strict-mcp-config");
});

test("a conversation that starts with a message doesn't start on the queue by itself", () => {
  expect(messageIntro("QUEUE")).toMatch(/applying to jobs[^]*"QUEUE"[^]*job summaries[^]*take no job from the queue/);
});

test("the conversation isn't cleared while applications are in process, unless exactly those are cancelled", () => {
  const queue = [{ job_id: 1, status: "queued" }, { job_id: 2, status: "in_progress" }, { job_id: 3, status: "ready" }, { job_id: 4, status: "needs_you" }, { job_id: 5, status: "applied" }];
  expect(clearRefusal([queue[0]!, queue[4]!], [], [])).toBe("");
  expect(clearRefusal(queue, [], [])).toContain("#2, #3, #4 are still in process");
  expect(clearRefusal(queue, [], [2, 3])).toContain("#4 is still in process");
  expect(clearRefusal(queue, [], [2, 3, 4])).toBe("");
  // Whether it went through can't be told, so not even by cancelling.
  expect(clearRefusal(queue, [3], [2, 3, 4])).toContain("submitting #3");
});
