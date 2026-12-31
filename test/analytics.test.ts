import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { milestones, summarize, type AnalyticsJob } from "../src/shared/analytics.js";

// A legacy database whose jobs have been through more than their current status says.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-analytics-"));
fs.mkdirSync(path.join(home, "data"));
const file = path.join(home, "data", "jobtracker.db");
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), file);
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
const old = new DatabaseSync(file);
const legacyApplied = old.prepare("SELECT id, person_id FROM jobs WHERE status = 'Applied'").get() as any;
old.prepare("INSERT INTO jobs (person_id, date_found, title, company, url, status, created_at, updated_at) VALUES (?, '2026-01-01', 'Old', 'Acme', 'https://x.example/old', 'Rejected', '2026-01-01T12:00:00.000Z', '2026-02-10T12:00:00.000Z')").run(legacyApplied.person_id);
const oldId = Number((old.prepare("SELECT MAX(id) AS id FROM jobs").get() as any).id);
old.close();

const db = await import("../src/core/db.js");
const { analyticsJobs } = await import("../src/core/analytics.js");
const find = (id: number) => analyticsJobs().find(j => j.id === id)!;

test("jobs from before the history are filled in, and guesses say so", () => {
  expect(find(legacyApplied.id)).toMatchObject({ applied_at: expect.any(String), applied_estimated: false, heard_at: null });
  expect(find(oldId)).toMatchObject({ applied_at: expect.any(String), applied_estimated: true, heard_at: expect.any(String), interviewed_at: null });
});

test("every status change is recorded, and goes with its job", () => {
  const person = db.addPerson("Pat");
  const id = db.addJobs([{ title: "Engineer", company: "Initech", url: "https://x.example/1" }], person.id).jobs[0].id;
  db.updateJob({ id }, { status: "Applied" });
  db.updateJob({ id }, { note: "no change" });
  const history = () => db.db.prepare("SELECT status FROM job_status_history WHERE job_id = ? ORDER BY id").all(id).map((r: any) => r.status);
  expect(history()).toEqual(["new", "Applied"]);
  expect(analyticsJobs({ personId: person.id })).toHaveLength(1);
  expect(find(id).applied_at).toBeTruthy();
  db.updateJob({ id }, { status: "Duplicate" });
  expect(analyticsJobs({ personId: person.id })).toHaveLength(0);
  db.deleteJob({ id });
  expect(history()).toEqual([]);
});

const at = (day: number, sec = 0) => new Date(2026, 5, day, 12, 0, sec).toISOString();
const path_ = (...steps: [string, number, number?][]) => milestones(steps.map(([status, day, sec]) => ({ status, changed_at: at(day, sec) })));

test("milestones", () => {
  expect(path_(["new", 1], ["Applied", 2], ["Interviewing", 9], ["Rejected", 12])).toMatchObject({ applied_at: at(2), heard_at: at(9), interviewed_at: at(9), offer_at: null });
  // Statuses passed through with the arrow keys were never reached.
  expect(path_(["Applied", 2], ["Interviewing", 9, 0], ["Offer", 9, 1], ["Rejected", 9, 2])).toMatchObject({ heard_at: at(9, 2), interviewed_at: null, offer_at: null });
  // Moving back takes back; closing doesn't.
  expect(path_(["Applied", 2], ["Interviewing", 9], ["Applied", 10])).toMatchObject({ applied_at: at(2), heard_at: null, interviewed_at: null });
  expect(path_(["Applied", 2], ["Interested", 3])).toMatchObject({ applied_at: null });
  expect(path_(["Applied", 2], ["No Longer Available", 5])).toMatchObject({ applied_at: at(2), heard_at: null });
  expect(path_(["new", 1], ["Not Interested", 5])).toMatchObject({ applied_at: null });
});

const job = (applied: Date | null, more: Partial<AnalyticsJob> = {}): AnalyticsJob => ({
  id: 1, date_found: "2026-06-20", status: "Applied", rejection_reason: "", referred_by: "", via_recruiter: 0,
  applied_at: applied?.toISOString() ?? null, applied_estimated: false, heard_at: null, interviewed_at: null, offer_at: null, ...more,
});
const now = new Date(2026, 5, 30, 15);

test("a period's numbers", () => {
  const s = summarize([
    job(new Date(2026, 5, 30, 23, 30), {}), // late in the evening is still that day
    job(new Date(2026, 5, 24, 0, 5), { heard_at: new Date(2026, 5, 28).toISOString(), referred_by: "Al", status: "Rejected" }),
    job(new Date(2026, 5, 23, 23, 55)),
    job(new Date(2026, 4, 1)),
    job(null, { status: "Not Interested", rejection_reason: "Low Salary" }),
    job(null, { date_found: "2026-06-25" }),
  ], 7, now);
  expect(s.funnel).toEqual({ applied: 2, heard: 1, interviewed: 0, offers: 0 });
  expect(s.previous).toBe(1);
  expect(s.perDay).toBeCloseTo(2 / 7);
  expect(s.buckets.map(b => b.count)).toEqual([1, 0, 0, 0, 0, 0, 1]);
  expect(s).toMatchObject({ found: 1, medianWait: 4, weekly: false, best: { day: "2026-06-30", count: 1 } });
  expect(s.sources.map(x => [x.name, x.applied, x.heard])).toEqual([["Referral", 1, 1], ["Applied directly", 1, 0]]);
});

test("why jobs were passed over: each reason counts, jobs without one come last", () => {
  const passed = (rejection_reason: string) => job(null, { status: "Not Interested", rejection_reason });
  const s = summarize([passed("Low Salary\nNot Remote"), passed("Low Salary"), passed(""), passed(""), passed(""), job(null)], null, now);
  expect(s.passed).toBe(5);
  expect(s.reasons).toEqual([{ name: "Low Salary", count: 2 }, { name: "Not Remote", count: 1 }, { name: "No reason given", count: 3 }]);
});

test("all time goes by week once it is long, and counts every application once", () => {
  const s = summarize([job(new Date(2026, 0, 1, 9)), job(new Date(2026, 2, 8, 9)), job(new Date(2026, 5, 30, 9))], null, now);
  expect(s.weekly).toBe(true);
  expect(s.buckets.reduce((n, b) => n + b.count, 0)).toBe(3);
  expect(s.buckets[0].from).toBe("2026-01-01");
  expect(s.previous).toBeNull();
});

test("a new person is averaged from their first application; no jobs is all zeros", () => {
  expect(summarize([job(new Date(2026, 5, 29, 9)), job(new Date(2026, 5, 30, 9))], 90, now)).toMatchObject({ perDay: 1, previous: null });
  expect(summarize([], null, now)).toMatchObject({ found: 0, perDay: 0, best: null, medianWait: null, funnel: { applied: 0 } });
});
