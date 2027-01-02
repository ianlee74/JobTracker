import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Limits on open applications per company, on a copy of the legacy fixture.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-limit-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const q = await import("../src/core/queue.js");
const search = await import("../src/core/search.js");
const { runTools } = await import("../src/providers/agent-api.js");

const person = (name: string) => db.listPeople().find((p: any) => p.name === name);
const ann = person("Ann Example");
const bob = person("Bob Example");
db.updatePerson(ann.id, { search_requirements: "Remote only" });
let n = 0;
const addJob = (company: string, status = "new", who = ann) => {
  n++;
  return db.addJobs([{ title: `Role ${n}`, company, url: `https://example.com/limit/${n}`, status }], who.id).jobs[0].id;
};
const company = (name: string, who = ann) => db.getCompany(name, { personId: who.id });

test("a company is at its limit while that many applications are open, for each person", () => {
  const [a] = [addJob("Capped", "Applied"), addJob("Capped", "No Response"), addJob("Capped", "Rejected"), addJob("Capped", "Interested")];
  expect(company("Capped")).toMatchObject({ max_open_applications: null, open_applications: 2, at_application_limit: false });
  db.upsertCompany("Capped", { max_open_applications: "2" });
  expect(company("Capped")).toMatchObject({ max_open_applications: 2, open_applications: 2, at_application_limit: true });
  expect(company("Capped", bob)).toMatchObject({ max_open_applications: 2, open_applications: 0, at_application_limit: false });
  expect(() => search.searchableCompany(ann.id, "Capped")).toThrow(/allows 2 open applications/);

  db.updateJob({ id: a }, { status: "Rejected" });
  expect(company("Capped").at_application_limit).toBe(false);
  expect(search.searchableCompany(ann.id, "Capped")).toBe("Capped");

  // Untracked ones count, and outlive a cleared favorite.
  db.upsertCompany("Capped", { favorite: true, other_applications: 1 }, { personId: ann.id });
  db.upsertCompany("Capped", { favorite: false }, { personId: ann.id });
  expect(company("Capped")).toMatchObject({ other_applications: 1, at_application_limit: true });
  db.upsertCompany("Capped", { max_open_applications: "" });
  expect(company("Capped")).toMatchObject({ max_open_applications: null, at_application_limit: false });
  for (const bad of [0, -1, 1.5, "three"]) expect(() => db.upsertCompany("Capped", { max_open_applications: bad })).toThrow(/whole number/);
  expect(() => db.upsertCompany("Capped", { other_applications: 1 })).toThrow(/per person/);
});

test("a search leaves out a company at its limit, and add_jobs refuses its jobs until a slot opens", async () => {
  const open = addJob("Full Inc", "Applied");
  db.upsertCompany("Full Inc", { favorite: true, max_open_applications: 1 }, { personId: ann.id });
  const text = search.renderPersonSection(db.getPerson(ann.id));
  expect(text).toContain("## At their application limit (skip these)");
  expect(text).toContain("- Full Inc: 1 open, limit 1");
  expect(text).not.toContain("- Full Inc: no job board");
  expect(search.searchConfig(db.getPerson(ann.id)).companies_at_application_limit).toEqual([{ name: "Full Inc", open_applications: 1, max_open_applications: 1 }]);

  const run = search.startRun(ann.id, "manual", "anthropic", "");
  const t = await runTools(run.id);
  const add = async (args = {}) => JSON.parse((await t.call("add_jobs", { person: "Ann Example", jobs: [{ title: "New role", company: "Full, Inc.", url: "https://full.example/1", summary: "Builds.", expectations: [], work_mode: "Remote", travel: "" }], ...args })).text);
  try {
    expect(await add({ include_at_application_limit: true })).toMatchObject({ added: 0, skipped_at_application_limit: [{ title: "New role", max_open_applications: 1 }] });
    const brief = JSON.parse((await t.call("list_companies", { person: "Ann Example", names: ["Full Inc"], brief: true })).text);
    expect(brief[0].at_application_limit).toBe(true);
    db.updateJob({ id: open }, { status: "Withdrew" });
    expect(search.renderPersonSection(db.getPerson(ann.id))).toContain("- Full Inc: no job board");
    expect((await add()).added).toBe(1);
  } finally {
    await t.close();
    search.finishRun(run.id, "succeeded");
  }
});

test("an application refused over the limit saves it and skips the company's other queued jobs", async () => {
  q.clearQueue(ann.id);
  const open = addJob("Picky", "Applied");
  const [a, b, c] = [addJob("Picky"), addJob("Picky"), addJob("Easygoing")];
  q.enqueueApplications(ann.id, [a, b, c]);
  await q.nextApplication(ann.id);
  // The site allows 3 and JobTracker knows of 1: two aren't tracked.
  expect(q.finishApplication(a, "limit_reached", { application_limit: 3 })).toMatchObject({ max_open_applications: 3, open_applications: 3, also_skipped: [b], counts: { skipped: 2, queued: 1 } });
  expect(company("Picky")).toMatchObject({ other_applications: 2, at_application_limit: true });
  expect(db.getJob({ id: a }).status).toBe("new");
  expect(q.listQueue(ann.id).find((r: any) => r.job_id === b).note).toMatch(/Picky allows 3 open applications/);
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: c } });
  db.updateJob({ id: open }, { status: "Rejected" });
  expect(company("Picky").at_application_limit).toBe(false);
});

test("at the limit nothing is started or written, and queued jobs wait for the forms before them", async () => {
  const app = await import("../src/core/application.js");
  const { generateJobDocuments } = await import("../src/core/generate.js");
  const bulk = await import("../src/renderer/bulk.js");
  q.clearQueue(ann.id);
  db.addCompany("Tight", { max_open_applications: 1 });
  const [a, b, c, other] = [addJob("Tight"), addJob("Tight"), addJob("Tight"), addJob("Roomy")];
  const noted = (id: number) => app.withLimitNotes([db.getJob({ id })])[0];
  expect(noted(a).application_limit).toBe("");
  expect(q.enqueueApplications(ann.id, [a, b, other]).rejected).toEqual([]);
  await q.nextApplication(ann.id);
  q.finishApplication(a, "ready", { proposed_salary: null });
  // The form waiting for Submit would take Tight's only place.
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: other } });
  q.finishApplication(other, "skipped", { note: "x" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ wait: true });
  q.finishApplication(a, "applied");
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true });
  expect(q.listQueue(ann.id).find((r: any) => r.job_id === b)).toMatchObject({ status: "skipped", note: expect.stringMatching(/Maximum applications already submitted to Tight/) });

  expect(q.enqueueApplications(ann.id, [c])).toMatchObject({ rejected: [{ job_id: c, reason: expect.stringMatching(/Maximum applications/) }] });
  await expect(generateJobDocuments({ id: c })).rejects.toThrow(/Maximum applications already submitted to Tight: you have 1 open and it allows 1/);
  await expect(app.applicationProfile(db.getJob({ id: c }))).rejects.toThrow(/Maximum applications/);
  await expect(app.applicationPrompt(db.getJob({ id: c }))).rejects.toThrow(/Maximum applications/);
  // No job of the company can be ticked; only those still to apply for carry the warning.
  expect([a, c].map(id => bulk.canSelect(noted(id)))).toEqual([false, false]);
  expect([a, c].map(id => Boolean(bulk.limitWarning(noted(id))))).toEqual([false, true]);
  expect(bulk.wantsDocs({ status: "new" }, { ...noted(c), status: "Interested" })).toBe(false);

  db.updateJob({ id: a }, { status: "Rejected" });
  expect(bulk.canSelect(noted(c))).toBe(true);
  expect(q.enqueueApplications(ann.id, [c]).rejected).toEqual([]);
  // Reached while this one is being filled in.
  await q.nextApplication(ann.id);
  db.updateJob({ id: b }, { status: "Applied" });
  expect(() => q.finishApplication(c, "ready", { proposed_salary: null })).toThrow(/Maximum applications.*unsubmitted/);
  expect(q.listQueue(ann.id).find((r: any) => r.job_id === c).status).toBe("skipped");
  // Taken up again in a new session.
  db.updateJob({ id: b }, { status: "Rejected" });
  q.enqueueApplications(ann.id, [c]);
  await q.nextApplication(ann.id);
  db.updateJob({ id: b }, { status: "Applied" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true, at_limit: [{ job_id: c }] });
});

test("a refusal without a number, for a job outside the queue, uses what is open now", () => {
  addJob("Vague", "Applied");
  addJob("Vague", "Interviewing");
  const job = addJob("Vague");
  expect(q.finishApplication(job, "limit_reached")).toMatchObject({ max_open_applications: 2, open_applications: 2 });
  // The saved limit isn't lowered or raised by a later refusal that states none.
  expect(q.finishApplication(job, "limit_reached")).toMatchObject({ max_open_applications: 2 });
  expect(q.finishApplication(addJob("Unknown Co"), "limit_reached")).toMatchObject({ max_open_applications: 1, open_applications: 1 });
  expect(() => q.finishApplication(addJob("Vague", "Applied"), "limit_reached")).toThrow(/already recorded as applied/);
});
