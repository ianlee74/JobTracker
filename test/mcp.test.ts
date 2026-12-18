import { afterAll, beforeAll, expect, test } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import electron from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Spawns the built `--mcp` entry (run `npm run build` first) against a scratch home, as Claude
 * Desktop would, and checks the tool set against a snapshot: the 24 tools of the old server
 * keep their names and arguments (fixed constraint 3).
 */
const built = fs.existsSync(path.resolve("out/main/index.js"));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-mcp-"));
let client: Client;

beforeAll(async () => {
  if (!built) {
    if (process.env.CI) throw new Error("Run npm run build before the tests.");
    return;
  }
  fs.mkdirSync(path.join(home, "data"), { recursive: true });
  fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
  const transport = new StdioClientTransport({
    command: electron as unknown as string,
    args: [".", "--mcp"],
    env: { ...(process.env as Record<string, string>), JOBTRACKER_HOME: home },
  });
  client = new Client({ name: "test", version: "1" });
  await client.connect(transport);
});

afterAll(async () => {
  await client?.close();
});

test.skipIf(!built && !process.env.CI)("lists the same tools with the same arguments", async () => {
  const { tools } = await client.listTools();
  const shape = Object.fromEntries(
    tools.map((t) => [t.name, Object.keys((t.inputSchema as { properties?: object }).properties ?? {}).sort()]),
  );
  expect(shape).toMatchSnapshot();
});

test.skipIf(!built && !process.env.CI)("reads and writes the database", async () => {
  const add = await client.callTool({
    name: "add_jobs",
    arguments: { person: "Ann Example", jobs: [{ title: "Platform Engineer", company: "Hooli", url: "https://hooli.example/1" }] },
  });
  expect(JSON.stringify(add.content)).toContain("added");
  const list = await client.callTool({ name: "list_jobs", arguments: { person: "Ann Example", company: "Hooli" } });
  expect(JSON.stringify(list.content)).toContain("Platform Engineer");
});
