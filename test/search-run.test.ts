import { beforeAll, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The search-run MCP server in-process, on a copy of the legacy fixture.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-run-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const search = await import("../src/core/search.js");
const { runTools } = await import("../src/providers/agent-api.js");

let ann: any;
beforeAll(() => {
  ann = db.listPeople().find((p: any) => p.name === "Ann Example");
  db.updatePerson(ann.id, { search_requirements: "Remote only", search_max_jobs: 2 });
});

test("one run per person at a time; a stale run is swept", () => {
  const r1 = search.startRun(ann.id, "manual", "codex", "");
  expect(() => search.startRun(ann.id, "schedule", "codex", "")).toThrow(search.RunLockedError);
  // The process running it died two minutes ago.
  db.db.prepare("UPDATE search_runs SET heartbeat_at = ? WHERE id = ?").run(new Date(Date.now() - 3 * 60_000).toISOString(), r1.id);
  const r2 = search.startRun(ann.id, "schedule", "codex", "");
  expect(search.getRun(r1.id).status).toBe("failed");
  expect(search.getRun(r1.id).error).toMatch(/Interrupted/);
  search.finishRun(r2.id, "succeeded", { report: "ok" });
});

test("a search run's tools: withheld writes, job cap, person lock, limited update_job", async () => {
  const run = search.startRun(ann.id, "manual", "anthropic", "");
  const t = await runTools(run.id);
  try {
    const names = t.tools.map((x) => x.name).sort();
    expect(names).toContain("add_jobs");
    expect(names).toContain("get_search_config");
    expect(names).not.toContain("delete_job");
    expect(names).not.toContain("update_person");
    expect(names).not.toContain("generate_documents");

    const job = (n: number) => ({ title: `Engineer ${n}`, company: "Initech", url: `https://initech.example/jobs/${n}`, summary: "Builds the TPS platform.", expectations: ["On-call every third week"], work_mode: "Hybrid", travel: "Up to 10%" });
    // The search has read the posting, so every job comes with what it says.
    expect((await t.call("add_jobs", { person: "Ann Example", jobs: [{ title: "Bare", company: "Initech", url: "https://initech.example/jobs/bare" }] })).isError).toBe(true);
    expect(names).not.toContain("summarize_jobs");
    const first = JSON.parse((await t.call("add_jobs", { person: "Ann Example", jobs: [job(1), job(2), job(3)] })).text);
    expect(first.added).toBe(2);
    expect(first.limit_reached).toBe(true);
    expect(first.added_jobs[0]).toMatchObject({ summary: "Builds the TPS platform.", expectations: "On-call every third week", work_mode: "Hybrid", travel: "Up to 10%" });
    const second = JSON.parse((await t.call("add_jobs", { person: "Ann Example", jobs: [job(4)] })).text);
    expect(second.limit_reached).toBe(true);
    expect(second.added).toBe(0);
    expect(search.getRun(run.id).jobs_added).toBe(2);

    expect((await t.call("add_jobs", { person: "Bob Example", jobs: [job(5)] })).isError).toBe(true);

    const old = db.listJobs({ personId: ann.id }).find((j: any) => j.status === "new" && j.company !== "Initech");
    if (old) {
      expect((await t.call("update_job", { id: old.id, status: "Applied" })).isError).toBe(true);
      const ok = await t.call("update_job", { id: old.id, status: "No Longer Available", append_note: "AI determined job is no longer available." });
      expect(ok.isError).toBe(false);
    }
    const added = db.listJobs({ personId: ann.id }).find((j: any) => j.company === "Initech");
    db.db.prepare("UPDATE jobs SET availability_checked_at = '' WHERE id = ?").run(added.id);
    expect(JSON.parse((await t.call("confirm_jobs_open", { job_ids: [added.id] })).text)).toEqual({ confirmed: [added.id] });
    expect(db.getJob({ id: added.id }).availability_checked_at).not.toBe("");
    const bob = db.listPeople().find((p: any) => p.name === "Bob Example");
    const [other] = db.addJobs([job(6)], bob.id).jobs;
    expect((await t.call("confirm_jobs_open", { job_ids: [other.id] })).isError).toBe(true);
    expect((await t.call("update_job", { id: added.id, status: "No Longer Available" })).isError).toBe(true);

    const cfg = JSON.parse((await t.call("get_search_config", { person: "Ann Example" })).text);
    expect(cfg.ready).toBe(true);
    expect(cfg.limits.max_jobs).toBe(2);
    expect(cfg.rendered).toContain("## Hard requirements");
  } finally {
    await t.close();
    search.finishRun(run.id, "succeeded");
  }
});

test("a one-company run: scoped prompt, other companies refused, and the day's search still due", async () => {
  db.addCompany("Umbrella", { job_boards: "https://jobs.lever.co/umbrella" });
  db.upsertCompany("Hooli", { favorite: true }, { personId: ann.id });
  expect(search.searchableCompany(ann.id, "umbrella")).toBe("Umbrella");
  expect(() => search.searchableCompany(ann.id, "Nowhere Inc")).toThrow(/isn't a tracked company/);

  const person = db.getPerson(ann.id);
  const prompt = search.searchSystemPrompt(person, { company: "Umbrella" });
  expect(prompt).toContain("## Only one company: Umbrella");
  expect(prompt).toContain("https://jobs.lever.co/umbrella");
  expect(prompt).toContain("Remote only");
  expect(prompt).not.toContain("- Hooli:");
  expect(search.searchSystemPrompt(person)).toContain("- Hooli:");
  expect(search.searchSystemPrompt(person)).not.toContain("Only one company");

  const since = new Date();
  since.setFullYear(since.getFullYear() + 1); // nothing earlier in this file counts
  const run = search.startRun(ann.id, "manual", "anthropic", "", "Umbrella");
  db.db.prepare("UPDATE search_runs SET started_at = ? WHERE id = ?").run(new Date(since.getTime() + 1000).toISOString(), run.id);
  expect(search.companyRunActive(ann.id)).toBe(true);
  const t = await runTools(run.id);
  try {
    const job = (company: string) => ({ title: `Engineer at ${company}`, company, url: `https://jobs.example/${encodeURIComponent(company)}`, summary: "Builds things.", expectations: [], work_mode: "Remote", travel: "" });
    expect((await t.call("add_jobs", { person: "Ann Example", jobs: [job("umbrella"), job("Hooli")] })).isError).toBe(true);
    expect(search.getRun(run.id).jobs_added).toBe(0);
    const added = JSON.parse((await t.call("add_jobs", { person: "Ann Example", jobs: [job("umbrella")] })).text);
    expect(added.added_jobs[0].company).toBe("Umbrella");
  } finally {
    await t.close();
    search.finishRun(run.id, "succeeded");
  }
  expect(search.companyRunActive(ann.id)).toBe(false);
  expect(search.runSince(ann.id, since)).toBeNull();

  db.upsertCompany("Umbrella", { not_interested: true }, { personId: ann.id });
  expect(() => search.searchableCompany(ann.id, "Umbrella")).toThrow(/Not Interested/);
});
