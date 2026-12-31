import { afterAll, beforeAll, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The desktop app must open a database written by the old web app (fixed constraint 2):
 * test/fixtures/legacy/jobtracker.db was made by the pre-Electron server/db.js with synthetic
 * data. Core opens a copy, migrates it, and every old table and column must still be there
 * with the same type, so the old server could still open the file.
 */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jt-compat-"));
const fixture = path.resolve("test/fixtures/legacy/jobtracker.db");
const copy = path.join(dir, "jobtracker.db");

function schema(file: string) {
  const d = new DatabaseSync(file, { readOnly: true });
  const tables = d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
  const out: Record<string, Record<string, string>> = {};
  for (const { name } of tables) {
    out[name] = Object.fromEntries((d.prepare(`PRAGMA table_info(${name})`).all() as { name: string; type: string }[]).map((c) => [c.name, c.type]));
  }
  d.close();
  return out;
}

let core: typeof import("../src/core/db.js");
const before = schema(fixture);

beforeAll(async () => {
  fs.copyFileSync(fixture, copy);
  process.env.JOBTRACKER_DATA_DIR = dir;
  core = await import("../src/core/db.js");
});

afterAll(() => {
  core.db.close();
});

test("reads the old data", () => {
  const people = core.listPeople();
  expect(people.map((p) => p.name).sort()).toEqual(["Ann Example", "Bob Example", "Default"]);
  const ann = people.find((p) => p.name === "Ann Example");
  expect(ann.search_instructions).toBe("Remote backend roles, $150k+");
  const jobs = core.listJobs({ personId: ann.id });
  expect(jobs).toHaveLength(3);
  const applied = jobs.find((j) => j.status === "Applied");
  expect(applied.proposed_salary).toBe(170000);
  expect(jobs.find((j) => j.title === "Senior Backend Engineer").salary_min).toBe(150000);
  const rejected = jobs.find((j) => j.status === "Not Interested");
  expect(rejected).toMatchObject({ rejection_reason: "Not Qualified", missing_skills: "Go, Kubernetes" });
  expect(core.getCompany("Acme Corp").website).toBe("https://acme.example");
  expect(core.listContacts({}).map((c) => c.name)).toContain("Rita Recruiter");
  expect(core.listInterviews(applied.id)[0].questions).toHaveLength(1);
  expect(core.getJobDocument(applied.id, "resume").path).toBe("acme/resume.docx");
});

test("keeps every old table and column with its type", () => {
  const after = schema(copy);
  for (const [table, cols] of Object.entries(before)) {
    expect(after[table], `table ${table}`).toBeDefined();
    for (const [col, type] of Object.entries(cols)) expect(after[table]![col], `${table}.${col}`).toBe(type);
  }
});
