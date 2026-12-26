import { expect, test } from "vitest";
import { assistantArgs, chromeEnv, startRequest } from "../src/main/assistant.js";

// How the app starts Claude Code for the assistant (main/assistant.ts).
test("only the subscription's own sign-in is used, which Claude in Chrome needs", () => {
  expect(chromeEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" })).toEqual({ PATH: "p" });
});

test("the conversation says which jobs were picked, or which are being resumed", () => {
  const queue = [{ job_id: 9, status: "queued" }, { job_id: 5, status: "needs_you", note: "Colour?" }, { job_id: 4, status: "applied" }];
  expect(startRequest([9], queue)).toMatchObject({ shown: "Apply to #9", text: expect.stringContaining("#9") });
  expect(startRequest([], queue)).toMatchObject({ shown: "Resume #9, #5", text: expect.stringContaining("#5 (Colour?)") });
});

test("it has no shell or file writing, and asks the app about everything else", () => {
  const args = assistantArgs("mcp.json", "system.md", "opus");
  const value = (name: string) => args[args.indexOf(name) + 1];
  expect(value("--tools")).toBe("AskUserQuestion,Read,ToolSearch");
  expect(value("--permission-prompt-tool")).toBe("stdio");
  expect(value("--allowedTools")).not.toMatch(/delete|update|save|chrome|finish/);
  expect(args).toContain("--strict-mcp-config");
});
