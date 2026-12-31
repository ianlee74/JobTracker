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

const rows = (r: any) => JSON.parse(r.content[0].text);

test.skipIf(!built && !process.env.CI)("takes several reasons, and the retired status name", async () => {
  const call = async (name: string, args: object) => rows(await client.callTool({ name, arguments: { person: "Ann Example", ...args } }));
  const url = "https://passed.example/1";
  await call("add_jobs", { jobs: [{ title: "Passed", company: "Passed Inc", url, posting_skills: ["Go", "AWS"] }] });
  expect(await call("update_job", { url, status: "Not Moving Forward", rejection_reason: ["Low Salary", "Not Qualified"], missing_skills: "Go" }))
    .toMatchObject({ status: "Not Interested", rejection_reason: "Not Qualified\nLow Salary", missing_skills: "Go", posting_skills: "Go\nAWS" });
  expect(await call("list_jobs", { company: "Passed Inc", status: ["Not Moving Forward"], brief: true })).toHaveLength(1);
  // The status list a client is shown has the current names only.
  const update = (await client.listTools()).tools.find(t => t.name === "update_job")!;
  const { status } = update.inputSchema.properties as any;
  expect(status.enum).toContain("Not Interested");
  expect(status.enum).not.toContain("Not Moving Forward");
});

test.skipIf(!built && !process.env.CI)("pages list_jobs and trims list_companies", async () => {
  await client.callTool({
    name: "add_jobs",
    arguments: {
      person: "Ann Example",
      jobs: [
        { title: "Pager One", company: "Initech", url: "https://initech.example/1", date_found: "2026-01-01" },
        { title: "Pager Two", company: "Initech", url: "https://initech.example/2", date_found: "2026-01-02" },
        { title: "Pager Three", company: "Initech", url: "https://initech.example/3", date_found: "2026-01-03" },
      ],
    },
  });
  const page = (offset: number) => client.callTool({ name: "list_jobs", arguments: { person: "Ann Example", company: "Initech", brief: true, limit: 2, offset } });
  expect(rows(await page(0)).map((j: any) => j.title)).toEqual(["Pager Three", "Pager Two"]);
  expect(rows(await page(2)).map((j: any) => j.title)).toEqual(["Pager One"]);
  const ranged = await client.callTool({ name: "list_jobs", arguments: { person: "Ann Example", company: "Initech", since: "2026-01-02", until: "2026-01-02" } });
  expect(rows(ranged).map((j: any) => j.title)).toEqual(["Pager Two"]);

  await client.callTool({ name: "update_company", arguments: { name: "Initech", person: "Ann Example", note: "long note", not_interested: true } });
  const brief = rows(await client.callTool({ name: "list_companies", arguments: { person: "Ann Example", names: ["initech"], brief: true } }));
  expect(brief).toHaveLength(1);
  expect(brief[0]).toMatchObject({ name: "Initech", not_interested: true, has_logo: expect.any(Boolean) });
  expect(brief[0].note).toBeUndefined();
});
