import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyBlockers, applyTag, bulkTargets, queueSummary, stillWantsDocs, wantsDocs } from "../src/renderer/bulk.js";

// The application queue (core/queue.ts) on a copy of the legacy fixture, and the bulk action rules.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-queue-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const q = await import("../src/core/queue.js");

const ann = db.listPeople().find((p: any) => p.name === "Ann Example");
let n = 0;
const addJob = (fields = {}) => {
  n++;
  return db.addJobs([{ title: `Role ${n}`, company: "Acme", url: `https://example.com/q/${n}`, ...fields }], ann.id).jobs[0].id;
};
const statuses = () => Object.fromEntries(q.listQueue(ann.id).map((r: any) => [r.job_id, r.status]));

test("jobs are applied to in order, and applied sets the job's status", async () => {
  q.clearQueue(ann.id);
  const [a, b] = [addJob(), addJob()];
  expect(q.enqueueApplications(ann.id, [a, b, a]).queue.map((r: any) => r.job_id)).toEqual([a, b]);

  const first: any = await q.nextApplication(ann.id);
  expect(first).toMatchObject({ done: false, resumed: false, job: { id: a }, counts: { queued: 1, in_progress: 1 } });
  expect(first.instructions).toContain("Working through the queue");
  expect(first.answers).toContain("Job Application Standard Answers");

  // A new session gets the same job back, flagged, rather than silently repeating or losing it.
  expect(await q.nextApplication(ann.id)).toMatchObject({ resumed: true, job: { id: a } });

  q.finishApplication(a, "applied", { proposed_salary: 150000, application_notes: "Asked about travel" });
  expect(db.getJob({ id: a })).toMatchObject({ status: "Applied", proposed_salary: 150000, application_notes: "Asked about travel" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ resumed: false, job: { id: b } });
  q.finishApplication(b, "skipped", { note: "Posting closed" });
  expect(db.getJob({ id: b }).status).toBe("new");
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true, counts: { applied: 1, skipped: 1 } });
});

test("a job that needs the person is set aside and can be taken again by id", async () => {
  q.clearQueue(ann.id);
  const [a, b] = [addJob(), addJob()];
  q.enqueueApplications(ann.id, [a, b]);
  await q.nextApplication(ann.id);
  expect(() => q.finishApplication(a, "needs_you")).toThrow(/note/);
  q.finishApplication(a, "needs_you", { note: "Sign in to Workday" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: b } });
  expect(await q.nextApplication(ann.id, a)).toMatchObject({ resumed: false, job: { id: a } });
  q.finishApplication(a, "applied");
  await expect(q.nextApplication(ann.id, a)).rejects.toThrow(/already finished/);
  expect(() => q.finishApplication(a, "skipped", { note: "x" })).toThrow(/already recorded as applied/);
});

test("filled-in jobs wait for the person while others start, up to the limit", async () => {
  q.clearQueue(ann.id);
  expect(db.getPerson(ann.id).apply_max_open).toBe(3);
  db.updatePerson(ann.id, { apply_max_open: 2 });
  const [a, b, c] = [addJob(), addJob(), addJob()];
  q.enqueueApplications(ann.id, [a, b, c]);
  await q.nextApplication(ann.id);
  q.finishApplication(a, "ready", { proposed_salary: null });
  expect(db.getJob({ id: a }).status).toBe("new");
  expect(await q.nextApplication(ann.id)).toMatchObject({ resumed: false, job: { id: b }, ready: [{ job_id: a }], max_open: 2 });
  q.finishApplication(b, "ready", { proposed_salary: null });
  const full: any = await q.nextApplication(ann.id);
  expect(full).toMatchObject({ done: false, wait: true, ready: [{ job_id: a }, { job_id: b }] });
  expect(full.job).toBeUndefined();
  expect(statuses()[c]).toBe("queued");

  // Submitting one makes room. Starting again leaves a filled-in job alone.
  q.finishApplication(a, "applied");
  q.enqueueApplications(ann.id, [b]);
  expect(statuses()).toEqual({ [b]: "ready", [c]: "queued" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: c } });
  q.finishApplication(c, "ready", { proposed_salary: null });
  // Nothing is queued, but the run isn't done until the person has submitted.
  db.updatePerson(ann.id, { apply_max_open: 3 });
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: false, wait: true });
  // A ready job whose tab is gone may have been submitted.
  expect(await q.nextApplication(ann.id, b)).toMatchObject({ resumed: true, job: { id: b }, ready: [{ job_id: c }] });
  q.finishApplication(b, "applied");
  db.updateJob({ id: c }, { status: "Applied" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true, counts: { ready: 0, applied: 2 } });
  expect(db.updatePerson(ann.id, { apply_max_open: 0 }).apply_max_open).toBe(1);
  db.updatePerson(ann.id, { apply_max_open: 3 });
});

test("a salary outside the posted range needs the person's agreement, and is recorded on submitting", async () => {
  q.clearQueue(ann.id);
  const [a, b, c] = [addJob({ salary: "$112,700 - $193,200" }), addJob(), addJob()];
  q.enqueueApplications(ann.id, [a, b, c]);
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { posted_salary: "$112,700 - $193,200", salary_max: 193200 } });
  expect(() => q.finishApplication(a, "ready")).toThrow(/proposed_salary/);
  expect(() => q.finishApplication(a, "ready", { proposed_salary: 195000 })).toThrow(/\$1,800 above the posted range/);
  expect(statuses()[a]).toBe("in_progress");
  q.finishApplication(a, "ready", { proposed_salary: 195000, salary_outside_range_confirmed: true });
  // "I submitted it" gives no salary: the one on the form is recorded.
  q.finishApplication(a, "applied");
  expect(db.getJob({ id: a }).proposed_salary).toBe(195000);

  // The posting's own range counts, and fills in a job that had none.
  expect(() => q.finishApplication(b, "ready", { proposed_salary: 80000, posted_salary: "$90,000 - $120,000" })).toThrow(/below/);
  q.finishApplication(b, "ready", { proposed_salary: 110000, posted_salary: "$90,000 - $120,000" });
  expect(db.getJob({ id: b })).toMatchObject({ salary_max: 120000, proposed_salary: null });
  db.updateJob({ id: b }, { status: "Applied" }); // marked by hand
  q.listQueue(ann.id);
  expect(db.getJob({ id: b }).proposed_salary).toBe(110000);
});

test("a job a recruiter is handling can't be applied to", async () => {
  q.clearQueue(ann.id);
  const [a, b, c] = [addJob({ via_recruiter: true }), addJob(), addJob()];
  expect(db.getJob({ id: a }).via_recruiter).toBe(1);
  const { queue, rejected } = q.enqueueApplications(ann.id, [a, b, c]);
  expect(queue.map((r: any) => r.job_id)).toEqual([b, c]);
  expect(rejected).toMatchObject([{ job_id: a, reason: expect.stringMatching(/recruiter/) }]);
  const app = await import("../src/core/application.js");
  await expect(app.applicationProfile(db.getJob({ id: a }))).rejects.toThrow(/recruiter/);
  await expect(app.applicationPrompt(db.getJob({ id: a }))).rejects.toThrow(/recruiter/);

  // Flagged while Claude is filling it in, and while it waits.
  await q.nextApplication(ann.id);
  db.updateJob({ id: b }, { via_recruiter: true });
  expect(() => q.finishApplication(b, "ready", { proposed_salary: null })).toThrow(/recruiter/);
  db.updateJob({ id: c }, { via_recruiter: true });
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true, counts: { skipped: 2 } });
  expect(db.getJob({ id: b }).status).toBe("new");

  // Clearing the flag lets it be picked again.
  expect(db.updateJob({ id: b }, { via_recruiter: false }).via_recruiter).toBe(0);
  expect(q.enqueueApplications(ann.id, [b])).toMatchObject({ queue: [{ job_id: b, status: "queued" }], rejected: [] });
});

test("a closed posting sets the job to No Longer Available", async () => {
  q.clearQueue(ann.id);
  const a = addJob();
  q.enqueueApplications(ann.id, [a]);
  await q.nextApplication(ann.id);
  expect(() => q.finishApplication(a, "closed")).toThrow(/note/);
  q.finishApplication(a, "closed", { note: "Page not found" });
  expect(db.getJob({ id: a }).status).toBe("No Longer Available");
  expect(q.listQueue(ann.id)).toMatchObject([{ job_id: a, status: "skipped", note: "Page not found" }]);
});

test("jobs marked Applied or closed elsewhere are never handed out", async () => {
  q.clearQueue(ann.id);
  const [a, b, c] = [addJob(), addJob(), addJob()];
  q.enqueueApplications(ann.id, [a, b, c]);
  db.updateJob({ id: a }, { status: "Interviewing" });
  db.updateJob({ id: b }, { status: "No Longer Available" });
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: c } });
  expect(statuses()).toEqual({ [a]: "applied", [b]: "skipped", [c]: "in_progress" });
  // Recording it anyway keeps the later status.
  q.finishApplication(a, "applied");
  expect(db.getJob({ id: a }).status).toBe("Interviewing");
});

test("starting again clears finished jobs, keeps waiting ones and refuses what can't be applied to", async () => {
  q.clearQueue(ann.id);
  const [a, b, c] = [addJob(), addJob(), addJob()];
  const local = addJob({ url: "file:///C:/postings/a.pdf" });
  q.enqueueApplications(ann.id, [a, b]);
  await q.nextApplication(ann.id);
  q.finishApplication(a, "applied");
  await q.nextApplication(ann.id);
  q.finishApplication(b, "needs_you", { note: "CAPTCHA" });
  const { rejected } = q.enqueueApplications(ann.id, [a, b, c, local, 999999]);
  expect(statuses()).toEqual({ [b]: "queued", [c]: "queued" });
  expect(rejected.map((r) => r.job_id)).toEqual([a, local, 999999]);
  db.deleteJob({ id: c });
  expect(statuses()).toEqual({ [b]: "queued" });
  expect(q.queueCommand(ann.id)).toContain('person "Ann Example"');
});

test("jobs picked now go ahead of ones left waiting, and take one that needed the person with them", () => {
  const [a, b, c, d] = [addJob(), addJob(), addJob(), addJob()];
  q.clearQueue(ann.id);
  q.enqueueApplications(ann.id, [a, b]);
  q.finishApplication(a, "needs_you", { note: "Sign in" });
  const order = (ids: number[]) => q.enqueueApplications(ann.id, ids).queue.map((r: any) => r.job_id);
  expect(order([c, d])).toEqual([c, d, a, b]);
  expect(order([b, a])).toEqual([b, a, c, d]);
  expect(q.listQueue(ann.id).every((r: any) => r.status === "queued")).toBe(true);
  q.clearQueue(ann.id);
});

test("jobs of one pick that follow as their documents are ready keep its order and its finished rows", () => {
  const [old, a, b, c, d] = [addJob(), addJob(), addJob(), addJob(), addJob()];
  q.clearQueue(ann.id);
  q.enqueueApplications(ann.id, [old, d]);
  q.finishApplication(d, "skipped", { note: "Posting closed" });
  const rows = (ids: number[], earlier?: number[]) => q.enqueueApplications(ann.id, ids, earlier).queue.map((r: any) => [r.job_id, r.status]);
  expect(rows([a])).toEqual([[a, "queued"], [old, "queued"]]);
  q.finishApplication(a, "applied");
  expect(rows([b], [a])).toEqual([[b, "queued"], [a, "applied"], [old, "queued"]]);
  expect(rows([c], [a, b]).filter(([, s]: any) => s === "queued").map(([id]: any) => id)).toEqual([b, c, old]);
  // One set aside for the person isn't tried again just because another follows.
  q.finishApplication(b, "needs_you", { note: "Sign in" });
  q.finishApplication(c, "skipped", { note: "Not this one" });
  // A finished job that is picked again gets a fresh row.
  expect(Object.fromEntries(rows([c], [a, b]) as any)).toEqual({ [a]: "applied", [b]: "needs_you", [c]: "queued", [old]: "queued" });
  q.clearQueue(ann.id);
});

test("documents are written for a job that becomes Interested without them", () => {
  const job = (status: string, doc_kinds = "") => ({ status, doc_kinds });
  expect(wantsDocs(job("new"), job("Interested"))).toBe(true);
  expect(wantsDocs(null, job("Interested", "resume"))).toBe(true);
  expect(wantsDocs(job("Interested"), job("Interested"))).toBe(false);
  expect(wantsDocs(job("new"), job("Interested", "resume,cover_letter"))).toBe(false);
  expect(wantsDocs(job("new"), job("Not Interested"))).toBe(false);
  expect([job("Interested"), job("Not Interested"), job("Interested", "resume,cover_letter")].map(stillWantsDocs)).toEqual([true, false, false]);
});

test("only jobs Claude has started and not finished are tagged", () => {
  const label = (status: string) => applyTag({ status, note: "" })?.label ?? null;
  expect(["queued", "in_progress", "ready", "needs_you", "applied", "skipped"].map(label))
    .toEqual([null, "Applying…", "Ready to submit", "Applying: needs you", null, null]);
  expect(applyTag({ status: "needs_you", note: "Sign in" })!.title).toBe("Sign in");
  expect(applyTag(undefined)).toBeNull();
});

test("bulk actions apply only to the jobs they fit", () => {
  const docs = "resume,cover_letter";
  const jobs = [
    { id: 1, status: "new", url: "https://x.example/1", doc_kinds: "" },
    { id: 2, status: "Interested", url: "https://x.example/2", doc_kinds: docs },
    { id: 3, status: "Interested", url: "file:///C:/a.pdf", doc_kinds: docs },
    { id: 4, status: "Applied", url: "https://x.example/4", doc_kinds: docs },
  ];
  const ids = (list: any[]) => list.map((j) => j.id);
  const t = bulkTargets(jobs);
  expect([ids(t.interested), ids(t.generate), ids(t.apply)]).toEqual([[1], [1], [2]]);
  expect(applyBlockers(jobs)).toBe("1 without documents, 1 with no web address, 1 already applied to or closed");
  expect(applyBlockers([jobs[1]])).toBe("");
  // With an AI provider, the missing documents get written first.
  expect(ids(bulkTargets(jobs, true).apply)).toEqual([1, 2]);
  expect(applyBlockers(jobs, true)).toBe("1 with no web address, 1 already applied to or closed");
  expect(queueSummary([{ status: "queued" }, { status: "applied" }, { status: "ready" }, { status: "queued" }])).toBe("1 applied · 1 ready to submit · 2 waiting");
});

test("clearing the assistant drops the saved conversation and the cancelled applications, not the jobs still waiting", async () => {
  const { clearAssistant, readSaved, writeSaved } = await import("../src/main/assistant.js");
  q.clearQueue(ann.id);
  const [a, b] = [addJob(), addJob()];
  q.enqueueApplications(ann.id, [a, b]);
  await q.nextApplication(ann.id, a);
  writeSaved(ann.id, { sessionId: "s-1", items: [], questions: [], ready: [], paused: true, unasked: [], current: a, tabJobs: [], sites: [], salaryOk: [], labels: [] });
  expect(() => clearAssistant(ann.id)).toThrow(`#${a} is still in process`);
  expect(readSaved(ann.id)).not.toBeNull();
  clearAssistant(ann.id, [a]);
  expect(readSaved(ann.id)).toBeNull();
  expect(statuses()).toEqual({ [b]: "queued" });
  expect(db.getJob({ id: a }).status).toBe("new");
  q.clearQueue(ann.id);
});
