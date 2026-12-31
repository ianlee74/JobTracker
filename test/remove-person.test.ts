import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Removing a person (core/db.ts deletePerson) on a copy of the legacy fixture.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-remove-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const search = await import("../src/core/search.js");
const queue = await import("../src/core/queue.js");
const emails = await import("../src/core/job-emails.js");

let n = 0;
const addJob = (personId: number) => db.addJobs([{ title: `Role ${++n}`, company: "Acme", url: `https://example.com/r/${n}` }], personId).jobs[0].id;
const rows = (table: string, personId: number) => db.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE person_id = ?`).get(personId).n;

test("a person goes with everything that is only theirs, and nobody else's", () => {
  const [gone, kept] = [db.addPerson("Gone"), db.addPerson("Kept")];
  const contact = db.addContact({ name: "Rae Recruiter", company: "Acme" });
  const [job, other] = [addJob(gone.id), addJob(kept.id)];
  const [interview, keptInterview] = [job, other].map(id => db.addInterview(id, { type: "", notes: "Hi" }));
  for (const p of [gone, kept]) {
    db.upsertCompany("Acme", { favorite: true }, { personId: p.id });
    search.recordSkippedRun(p.id, "manual", "No provider");
    emails.saveEmailAccount(p.id, "gmail", "shared@example.com");
  }
  queue.enqueueApplications(gone.id, [job]);
  queue.enqueueApplications(kept.id, [other]);

  expect(db.deletePerson(gone.id)).toBe(true);

  expect(db.getPerson(gone.id)).toBeNull();
  expect(db.getInterview(interview.id)).toBeNull();
  for (const t of ["jobs", "company_flags", "search_runs", "email_accounts", "application_queue"]) {
    expect([t, rows(t, gone.id), rows(t, kept.id)]).toEqual([t, 0, 1]);
  }
  expect(db.getInterview(keptInterview.id)).toBeTruthy();
  expect(db.getContact(contact.id)).toBeTruthy();
  expect(db.getCompany("Acme")).toBeTruthy();
  expect(db.deletePerson(gone.id)).toBe(false);
});

test("a person whose search is running stays, with their jobs", () => {
  const busy = db.addPerson("Busy");
  addJob(busy.id);
  const run = search.startRun(busy.id, "manual", "claude-code", "");
  expect(() => db.deletePerson(busy.id)).toThrow(/is running/);
  expect(rows("jobs", busy.id)).toBe(1);
  search.finishRun(run.id, "cancelled", {});
  expect(db.deletePerson(busy.id)).toBe(true);
});

test("the last person stays", () => {
  const [last, ...others] = db.listPeople();
  for (const p of others) db.deletePerson(p.id);
  expect(() => db.deletePerson(last.id)).toThrow(/only person/);
  expect(db.listPeople()).toHaveLength(1);
});
