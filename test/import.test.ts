import { expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { importDataFolder, rewritePath } from "../src/core/import.js";

// Windows spellings (drive letters, backslashes, any case) only resolve as paths on Windows.
test.skipIf(process.platform !== "win32")("rewrites paths inside the old folder, in every spelling", () => {
  const from = "C:\\Code\\JobTracker\\data";
  const to = "C:\\Users\\ann\\AppData\\Local\\JobTracker\\data";
  expect(rewritePath("C:\\Code\\JobTracker\\data\\standard-resume-1.docx", from, to)).toBe(path.join(to, "standard-resume-1.docx"));
  expect(rewritePath("c:\\code\\jobtracker\\data\\x.docx", from, to)).toBe(path.join(to, "x.docx"));
  expect(rewritePath("C:/Code/JobTracker/data/postings/a.html", from, to)).toBe(path.join(to, "postings", "a.html"));
  expect(rewritePath("file:///C:/Code/JobTracker/data/postings/a%20b.html", from, to)).toBe(pathToFileURL(path.join(to, "postings", "a b.html")).href);
  expect(rewritePath("https://example.com/job", from, to)).toBe("https://example.com/job");
  expect(rewritePath("C:\\Users\\ann\\OneDrive\\docs", from, to)).toBe("C:\\Users\\ann\\OneDrive\\docs");
});

test.skipIf(process.platform === "win32")("rewrites paths inside the old folder, POSIX spellings", () => {
  const from = "/Users/ann/Code/JobTracker/data";
  const to = "/Users/ann/Library/Application Support/JobTracker/data";
  expect(rewritePath("/Users/ann/Code/JobTracker/data/standard-resume-1.docx", from, to)).toBe(path.join(to, "standard-resume-1.docx"));
  expect(rewritePath("/Users/ann/Code/JobTracker/data/postings/a.html", from, to)).toBe(path.join(to, "postings", "a.html"));
  expect(rewritePath("file:///Users/ann/Code/JobTracker/data/postings/a%20b.html", from, to)).toBe(pathToFileURL(path.join(to, "postings", "a b.html")).href);
  expect(rewritePath("https://example.com/job", from, to)).toBe("https://example.com/job");
  expect(rewritePath("/Users/ann/Documents/cv.docx", from, to)).toBe("/Users/ann/Documents/cv.docx");
});

test("imports a legacy data folder: database, files, rewritten paths", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jt-imp-"));
  const old = path.join(tmp, "old");
  fs.mkdirSync(path.join(old, "postings"), { recursive: true });
  fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(old, "jobtracker.db"));
  fs.writeFileSync(path.join(old, "postings", "p.html"), "<p>posting</p>");
  fs.writeFileSync(path.join(old, "standard-resume-1.docx"), "x");
  const d = new DatabaseSync(path.join(old, "jobtracker.db"));
  d.prepare("UPDATE people SET resume_path = ? WHERE name = 'Ann Example'").run(path.join(old, "standard-resume-1.docx"));
  d.prepare("UPDATE jobs SET url = ? WHERE id = (SELECT MIN(id) FROM jobs)").run(pathToFileURL(path.join(old, "postings", "p.html")).href);
  d.close();

  const target = path.join(tmp, "new", "data");
  const r = importDataFolder(old, target);
  expect(r.jobs).toBe(4);
  expect(r.pathsRewritten).toBe(2);
  expect(fs.existsSync(path.join(target, "postings", "p.html"))).toBe(true);
  const n = new DatabaseSync(path.join(target, "jobtracker.db"), { readOnly: true });
  expect((n.prepare("SELECT resume_path FROM people WHERE name = 'Ann Example'").get() as any).resume_path).toBe(path.join(target, "standard-resume-1.docx"));
  expect((n.prepare("SELECT url FROM jobs WHERE id = (SELECT MIN(id) FROM jobs)").get() as any).url).toBe(pathToFileURL(path.join(target, "postings", "p.html")).href);
  n.close();
  expect(() => importDataFolder(old, target)).toThrow(/already exists/);
});

test("a skill in data/skills overrides the bundled one", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jt-skill-"));
  process.env.JOBTRACKER_DATA_DIR = path.join(tmp, "data");
  fs.mkdirSync(path.join(tmp, "data", "skills", "research-company"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "data", "skills", "research-company", "SKILL.md"), "---\nmodel: claude-test-1\n---\nMy own research steps.");
  const { loadSkill } = await import("../src/core/generate.js");
  const mine = await loadSkill("research-company");
  expect(mine.instructions).toBe("My own research steps.");
  expect(mine.model).toBe("claude-test-1");
  const bundled = await loadSkill("tailored-resume");
  expect(bundled.template).toBeTruthy();
});
