import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalStatus, parseReasons } from "../src/shared/statuses.js";
import { reasonFields, reasonsOf, reasonText } from "../src/renderer/reasons.js";

// Passing on a job: its reasons, and moving "Not Moving Forward" into "Not Interested" (core/db.ts).
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-passed-"));
const file = path.join(home, "data", "jobtracker.db");
fs.mkdirSync(path.join(home, "data"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

let db: typeof import("../src/core/db.js");
/** Starts the app's database again, as a restart would. */
const restart = async () => { db?.db.close(); vi.resetModules(); db = await import("../src/core/db.js"); };
const backups = () => (fs.existsSync(path.join(home, "data", "backups")) ? fs.readdirSync(path.join(home, "data", "backups")) : []);
let n = 0;
let owner: number;
const add = (fields = {}) => db.addJobs([{ title: `Role ${++n}`, company: "Acme", url: `https://example.com/${n}`, ...fields }], owner).jobs[0];

beforeAll(async () => { await restart(); owner = db.addPerson("Ann").id; });
beforeEach(() => db.db.exec("DELETE FROM jobs"));

test("moves old jobs over with their reasons, dates and history, as often as they turn up", async () => {
  const [low, both, plain, old, applied] = [add(), add(), add({ status: "Not Interested" }), add(), add({ status: "Applied" })].map((j: any) => j.id);
  const age = (id: number, status: string, reason: string, skills = "") => db.db.prepare("UPDATE jobs SET status = ?, rejection_reason = ?, missing_skills = ?, updated_at = '2026-01-02T00:00:00.000Z', status_changed_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(status, reason, skills, id);
  age(low, "Not Moving Forward", "Low Salary");
  age(both, "Not Moving Forward", "Not Qualified", "Go, Rust");
  age(old, "Not Moving Forward", "Not Interested");
  db.db.prepare(`INSERT INTO job_emails (person_id, account_id, job_id, message_id, received_at, kind, status_before, status_after) VALUES (?, 1, ?, 'm1', '2026-01-01', 'rejected', 'Not Moving Forward', 'Rejected')`).run(owner, applied);
  const history = db.db.prepare("SELECT id, job_id, changed_at FROM job_status_history ORDER BY id").all();
  await restart();
  expect(db.getJob({ id: low })).toMatchObject({ status: "Not Interested", rejection_reason: "Low Salary", updated_at: "2026-01-02T00:00:00.000Z", status_changed_at: "2026-01-01T00:00:00.000Z" });
  expect(db.getJob({ id: both })).toMatchObject({ status: "Not Interested", rejection_reason: "Not Qualified", missing_skills: "Go, Rust" });
  expect(db.getJob({ id: old })).toMatchObject({ status: "Not Interested", rejection_reason: "" });
  expect(db.getJob({ id: plain }).status).toBe("Not Interested");
  expect(db.getJob({ id: applied }).status).toBe("Applied");
  expect(db.db.prepare("SELECT id, job_id, changed_at FROM job_status_history ORDER BY id").all()).toEqual(history);
  expect(db.db.prepare("SELECT COUNT(*) AS n FROM job_status_history WHERE status = 'Not Moving Forward'").get().n).toBe(0);
  expect(db.db.prepare("SELECT status_before, status_after FROM job_emails").get()).toMatchObject({ status_before: "Not Interested", status_after: "Rejected" });
  expect(backups()).toHaveLength(1);
  const copy = new DatabaseSync(path.join(home, "data", "backups", backups()[0]!), { readOnly: true });
  expect(copy.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'Not Moving Forward'").get()!.n).toBe(3);
  copy.close();
  // Nothing to move: nothing is backed up. An older copy of the app writes the old status again: it moves too.
  await restart();
  expect(backups()).toHaveLength(1);
  age(plain, "Not Moving Forward", "Not Remote");
  await restart();
  expect(db.getJob({ id: plain })).toMatchObject({ status: "Not Interested", rejection_reason: "Not Remote" });
  expect(backups()).toHaveLength(2);
});

test("several reasons; the missing skills stay only with Not Qualified", () => {
  const { id } = add();
  const set = (fields: object) => db.updateJob({ id }, fields);
  expect(set({ status: "not moving forward", rejection_reason: ["low salary", "Not Qualified", "Too many meetings", "Low Salary"], missing_skills: "go,  Rust, Go" }))
    .toMatchObject({ status: "Not Interested", rejection_reason: "Not Qualified\nLow Salary\nToo many meetings", missing_skills: "go, Rust" });
  expect(set({ note: "x" })).toMatchObject({ rejection_reason: "Not Qualified\nLow Salary\nToo many meetings", missing_skills: "go, Rust" });
  expect(set({ rejection_reason: "Low Salary" })).toMatchObject({ rejection_reason: "Low Salary", missing_skills: "" });
  expect(set({ status: "Interested" })).toMatchObject({ rejection_reason: "" });
  expect(set({ rejection_reason: "Low Salary" })).toMatchObject({ status: "Interested", rejection_reason: "" });
  expect(() => set({ status: "Nope" })).toThrow(/Invalid status/);
});

test("a duplicate post becomes a Duplicate, not a job passed on", () => {
  const { id } = add();
  for (let i = 0; i < 2; i++) {
    expect(db.updateJob({ id }, { status: "Not Interested", rejection_reason: ["Duplicate Job Post", "Low Salary"] })).toMatchObject({ status: "Duplicate", rejection_reason: "" });
  }
  expect(add({ status: "Not Interested", rejection_reason: "duplicate job post" }).status).toBe("Duplicate");
});

test("the old status name still finds and adds jobs, and passed-on titles aren't added again", () => {
  add({ title: "Passed", status: "Not Moving Forward", rejection_reason: "Low Salary" });
  expect(db.listJobs({ status: ["Not Moving Forward", "Not Interested"] }).map((j: any) => j.rejection_reason)).toEqual(["Low Salary"]);
  const again = db.addJobs([{ title: "passed", company: "Acme", url: "https://example.com/again" }], owner, { skipPreviouslyRejected: true });
  expect(again).toMatchObject({ added: 0, skippedRejected: [{ title: "passed" }] });
  expect([canonicalStatus("NOT MOVING FORWARD"), canonicalStatus("applied"), canonicalStatus("x")]).toEqual(["Not Interested", "Applied", "x"]);
});

test("posting skills use the spelling already in use, at most 15", () => {
  add({ status: "Not Interested", rejection_reason: "Not Qualified", missing_skills: "Kubernetes" });
  expect(add({ posting_skills: ["kubernetes", "C, C++", "KUBERNETES", ""] }).posting_skills).toBe("Kubernetes\nC/C++");
  expect(add({ posting_skills: Array.from({ length: 20 }, (_, i) => `s${i}`) }).posting_skills.split("\n")).toHaveLength(15);
  expect(add().posting_skills).toBe("");
});

test("the questions read and write a job's reasons", () => {
  const job = { rejection_reason: "Not Qualified\nLow Salary\nToo many meetings", missing_skills: "Go, Rust" };
  const value = reasonsOf(job);
  expect(value).toMatchObject({ picks: ["Not Qualified", "Low Salary", "Other"], other: "Too many meetings", skills: ["Go", "Rust"] });
  expect(reasonFields(value)).toEqual({ status: "Not Interested", ...job });
  expect(reasonFields({ ...value, picks: ["Other"], other: " " })).toEqual({ status: "Not Interested", rejection_reason: "Other", missing_skills: "" });
  expect(reasonFields({ ...value, picks: ["Duplicate Job Post"] })).toEqual({ status: "Duplicate", rejection_reason: "", missing_skills: "" });
  expect(reasonText(job)).toBe("Not Qualified (Go, Rust), Low Salary, Too many meetings");
  expect(parseReasons("Not Interested in Location")).toEqual(["Location / Commute"]);
});
