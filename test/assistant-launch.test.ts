import { expect, test } from "vitest";
import { assistantArgs, chromeEnv } from "../src/main/assistant.js";

// How the app starts Claude Code for the assistant (main/assistant.ts).
test("only the subscription's own sign-in is used, which Claude in Chrome needs", () => {
  expect(chromeEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" })).toEqual({ PATH: "p" });
});

test("it has no shell or file writing, and asks the app about everything else", () => {
  const args = assistantArgs("mcp.json", "system.md", "opus");
  const value = (name: string) => args[args.indexOf(name) + 1];
  expect(value("--tools")).toBe("AskUserQuestion,Read,ToolSearch");
  expect(value("--permission-prompt-tool")).toBe("stdio");
  expect(value("--allowedTools")).not.toMatch(/delete|update|save|chrome/);
  expect(args).toContain("--strict-mcp-config");
});
