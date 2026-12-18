import { beforeEach, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// A scratch home before anything reads config.json.
process.env.JOBTRACKER_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "jt-ai-"));

const { normalizeProviders, writeConfig } = await import("../src/core/config.js");
const { PROVIDERS, generate, forgetStatus, aiStatus } = await import("../src/providers/index.js");
const { ProviderError } = await import("../src/providers/types.js");
const { newestGpt } = await import("../src/providers/openai.js");

const calls: string[] = [];
function fake(id: keyof typeof PROVIDERS, behave: { ready?: boolean; fail?: Error }) {
  PROVIDERS[id] = {
    ...PROVIDERS[id],
    status: async () => ({ ready: behave.ready !== false, detail: behave.ready === false ? "not set up" : "ok" }),
    models: async () => [],
    generate: async (_req, model) => {
      calls.push(`${id}:${model}`);
      if (behave.fail) throw behave.fail;
      return { text: `from ${id}`, model };
    },
  };
}
const req = { system: "s", blocks: [], instruction: "i", web: "none" as const, webUses: 0, what: "to test" };

beforeEach(() => {
  calls.length = 0;
  forgetStatus();
});

test("normalizes the provider list: each once, saved order, defaults appended", () => {
  const list = normalizeProviders([{ id: "codex", enabled: false, model: " gpt-x " }, { id: "codex" }, { id: "bogus" }]);
  expect(list.map((p) => p.id)).toEqual(["codex", "anthropic", "claude-code", "openai"]);
  expect(list[0]).toEqual({ id: "codex", enabled: false, model: "gpt-x" });
});

test("uses the highest provider that is on and ready", async () => {
  writeConfig({ providers: [{ id: "openai", enabled: false, model: "" }, { id: "anthropic", enabled: true, model: "" }, { id: "codex", enabled: true, model: "m1" }] as any });
  fake("openai", {});
  fake("anthropic", { ready: false });
  fake("codex", {});
  const r = await generate(req);
  expect(r.provider).toBe("codex");
  expect(calls).toEqual(["codex:m1"]);
  expect((await aiStatus()).active).toBe("codex");
});

test("falls back on a usage limit, but not on other errors", async () => {
  writeConfig({ providers: [{ id: "claude-code", enabled: true, model: "" }, { id: "codex", enabled: true, model: "" }] as any });
  fake("claude-code", { fail: new ProviderError("usage_limit", "limit") });
  fake("codex", {});
  expect((await generate(req)).provider).toBe("codex");

  fake("claude-code", { fail: new Error("Claude declined to test.") });
  await expect(generate(req)).rejects.toThrow("declined");
  expect(calls.at(-1)).toBe("claude-code:opus");
});

test("a skill's Claude model applies only to Claude providers", async () => {
  writeConfig({ providers: [{ id: "codex", enabled: true, model: "" }, { id: "claude-code", enabled: true, model: "" }] as any });
  fake("codex", { fail: new ProviderError("signed_out", "out") });
  fake("claude-code", {});
  await generate({ ...req, skillModel: "claude-sonnet-5-5" });
  expect(calls).toEqual(["codex:", "claude-code:claude-sonnet-5-5"]);
});

test("says AI isn't configured when nothing is on", async () => {
  writeConfig({ providers: ["anthropic", "claude-code", "codex", "openai"].map((id) => ({ id, enabled: false, model: "" })) as any });
  await expect(generate(req)).rejects.toThrow(/isn't configured/);
});

test("picks the newest plain GPT model", () => {
  expect(newestGpt(["gpt-4o", "gpt-5", "gpt-5.2", "gpt-5.2-mini", "gpt-10", "o3"])).toBe("gpt-10");
});
