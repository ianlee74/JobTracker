import { expect, test } from "vitest";
import { applyArgs, chromeEnv, macScript, windowsStartLine } from "../src/main/apply-session.js";

// How the app starts the application queue's Claude session (main/apply-session.ts).
test("only the subscription's own sign-in is used, which Claude in Chrome needs", () => {
  expect(chromeEnv({ PATH: "p", ANTHROPIC_API_KEY: "k", CLAUDE_CODE_OAUTH_TOKEN: "t" })).toEqual({ PATH: "p" });
});

test("the prompt can't be taken for another option's value", () => {
  const args = applyArgs("C:\\t\\mcp.json", "Go");
  expect(args.slice(-2)).toEqual(["--chrome", "Go"]);
  expect(args.join(" ")).not.toContain("delete_job");
});

test("on Windows, text can't end its quotes or expand a variable", () => {
  const line = windowsStartLine("C:\\bin\\claude.exe", ["--chrome", 'Queue for "A & B" 50%PATH%\nnow'], "C:\\My Docs");
  expect(line).toBe(`start "JobTracker applications" /D "C:\\My Docs" "C:\\bin\\claude.exe" "--chrome" "Queue for 'A & B' 50 percent PATH percent  now"`);
});

test("on macOS, the script drops API keys and quotes everything", () => {
  const s = macScript("/bin/claude", ["--chrome", "I'll $(x)"], "/Users/a b");
  expect(s).toContain("unset ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN");
  expect(s).toContain("cd '/Users/a b'");
  expect(s).toContain(`exec '/bin/claude' '--chrome' 'I'\\''ll $(x)'`);
});
