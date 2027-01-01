import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import electron from "electron";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { selfEnv } from "../src/core/paths.js";

/**
 * The MCP server that the assistant and searches start must be able to decrypt what the window
 * saved (API keys, mailbox sign-ins). Windows keeps the key for that in the Electron profile.
 */
const built = fs.existsSync(path.resolve("out/main/index.js"));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-secrets-"));
const profile = path.join(home, "window-profile");
// Stands in for Anthropic: takes only the saved key.
const api = http.createServer((req, res) => {
  const ok = req.headers["x-api-key"] === "saved-key";
  res.writeHead(ok ? 200 : 401, { "content-type": "application/json" }).end(JSON.stringify(ok ? { data: [], has_more: false } : { error: { message: "no" } }));
});

beforeAll(async () => {
  if (!built) return;
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  fs.mkdirSync(path.join(home, "data"));
  fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ providers: ["claude-code", "codex", "openai"].map((id) => ({ id, enabled: false })) }));
  execFileSync(electron as unknown as string, [path.resolve("test/helpers/encrypt-secret.cjs"), profile, path.join(home, "secrets.json"), "anthropic", "saved-key"], { timeout: 30_000, stdio: "pipe" });
}, 40_000);
afterAll(() => void api.close());

async function readsKey(env: Record<string, string>) {
  const { ANTHROPIC_API_KEY: _, JOBTRACKER_PROFILE: __, ...rest } = process.env as Record<string, string>;
  const client = new Client({ name: "test", version: "1" });
  await client.connect(new StdioClientTransport({
    command: electron as unknown as string, args: [".", "--mcp", "--assistant"],
    env: { ...rest, ANTHROPIC_BASE_URL: `http://127.0.0.1:${(api.address() as any).port}`, NO_PROXY: "127.0.0.1", ...env },
  }));
  try {
    const r: any = await client.callTool({ name: "configure_document_generation", arguments: { person: "Ann Example" } });
    return JSON.parse(r.content[0].text).api_credentials_found;
  } finally {
    await client.close();
  }
}

test.skipIf(!built && !process.env.CI)("the app's own MCP server reads the secrets the window saved", async () => {
  Object.assign(process.env, { JOBTRACKER_HOME: home, JOBTRACKER_DATA_DIR: path.join(home, "data"), JOBTRACKER_PROFILE: profile });
  const env = selfEnv();
  expect(env.JOBTRACKER_PROFILE).toBe(profile);
  expect(await readsKey(env)).toBe(true);
  // Why the profile is passed: on Windows, a profile of its own has another key.
  if (process.platform === "win32") expect(await readsKey({ JOBTRACKER_HOME: home, JOBTRACKER_DATA_DIR: path.join(home, "data") })).toBe(false);
}, 60_000);
