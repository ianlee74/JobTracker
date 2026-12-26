import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The standard application answers file and the Apply tab's prompt, on a copy of the legacy fixture.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-apply-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const app = await import("../src/core/application.js");

const person = () => db.listPeople().find((p: any) => p.name === "Ann Example");

test("the answers file defaults to the resume's folder and is created once from the template", () => {
  const resumeDir = path.join(home, "resumes");
  fs.mkdirSync(resumeDir);
  fs.writeFileSync(path.join(resumeDir, "resume.md"), "# Ann Example");
  db.updatePerson(person().id, { resume_path: path.join(resumeDir, "resume.md"), answers_path: "" });
  const file = path.join(resumeDir, app.ANSWERS_FILE_NAME);
  expect(app.answersPath(person())).toBe(file);
  expect(app.ensureAnswersFile(person())).toEqual({ path: file, created: true });
  expect(fs.readFileSync(file, "utf8")).toMatch(/## Work Authorization\n\n\| Question \| Answer \|/);
  fs.appendFileSync(file, "| Kept? | Yes |\n");
  expect(app.ensureAnswersFile(person()).created).toBe(false);
  expect(fs.readFileSync(file, "utf8")).toContain("| Kept? | Yes |");
});

test("a saved path wins over the default", () => {
  const custom = path.join(home, "elsewhere", "answers.md");
  db.updatePerson(person().id, { answers_path: custom });
  expect(app.answersPath(person())).toBe(custom);
  expect(app.ensureAnswersFile(person()).created).toBe(true);
});

test("new answers go under their section, or a new one, without changing existing lines", () => {
  const file = app.answersPath(person());
  const before = fs.readFileSync(file, "utf8");
  app.addAnswers(person(), [
    { question: "Willing to travel 25%?", answer: "Yes", section: "screening questions" },
    { question: "How did you hear | about us?", answer: "LinkedIn" },
  ]);
  const after = fs.readFileSync(file, "utf8");
  const lines = after.split("\n");
  const screening = lines.indexOf("## Screening Questions");
  const next = lines.findIndex((l, i) => i > screening && l.startsWith("## "));
  expect(lines.slice(screening, next)).toContain("| Willing to travel 25%? | Yes |");
  expect(after).toMatch(/## Added while applying\n\n\| Question \| Answer \|\n\| -------- \| ------ \|\n\| How did you hear \\\| about us\? \| LinkedIn \|/);
  for (const line of before.trim().split("\n")) expect(lines).toContain(line);
});

test("the prompt carries the job, the rules and the answers", async () => {
  const { jobs } = db.addJobs([{ title: "Data Engineer", company: "Acme", url: "https://example.com/apply/1" }], person().id);
  const prompt = await app.applicationPrompt(db.getJob({ id: jobs[0].id }));
  expect(prompt).toContain("Data Engineer at Acme");
  expect(prompt).toContain("https://example.com/apply/1");
  expect(prompt).toMatch(/Never click the final Submit/);
  expect(prompt).toContain("<answers>");
  expect(prompt).toContain("| Willing to travel 25%? | Yes |");
});

test("Claude gets today's date with the answers, to work out how long something has been", async () => {
  expect(app.today(new Date(2026, 0, 5, 23, 30))).toBe("January 5, 2026");
  const job = db.listJobs({ personId: person().id }).find((j: any) => j.company === "Acme");
  expect((await app.applicationProfile(job)).today).toBe(app.today());
  expect(await app.applicationPrompt(job)).toContain(`Today's date: ${app.today()}`);
});

test("a file with Windows line endings keeps them", () => {
  const file = app.answersPath(person());
  fs.writeFileSync(file, "# Answers\r\n\r\n## Preferences\r\n\r\n| Question | Answer |\r\n| -------- | ------ |\r\n| Remote? | Yes |\r\n");
  app.addAnswers(person(), [{ question: "Relocate?", answer: "No", section: "Preferences" }]);
  expect(fs.readFileSync(file, "utf8")).toBe("# Answers\r\n\r\n## Preferences\r\n\r\n| Question | Answer |\r\n| -------- | ------ |\r\n| Remote? | Yes |\r\n| Relocate? | No |\r\n");
});

test("a better answer takes the place of the saved one it names, and only of that one", () => {
  const file = app.answersPath(person());
  const rows = (years: string) => `# Answers\r\n\r\n| Question | Answer |\r\n| -------- | ------ |\r\n${years}\r\n| A \\| B? | Yes |\r\n| Remote? | Yes |\r\n| Remote? | No |\r\n`;
  const before = rows("| Years of C# | 14 |");
  fs.writeFileSync(file, before);
  expect(app.savedAnswer(person(), "years of  c#")).toBe("14");
  for (const q of ["A | B?", "A \\| B?"]) expect(app.savedAnswer(person(), q)).toBe("Yes");
  expect(app.savedAnswer(person(), "Years")).toBeNull();
  const fact = { question: "When did you start using C#?", answer: "2012" };
  // Missing or not the only one: nothing at all is written.
  for (const replaces of ["Years of Java", "Remote?"]) expect(() => app.addAnswers(person(), [{ question: "New?", answer: "Yes" }, { ...fact, replaces }])).toThrow(/Nothing was saved/);
  expect(fs.readFileSync(file, "utf8")).toBe(before);
  expect(app.addAnswers(person(), [{ ...fact, replaces: "Years of C#" }]).replaced).toEqual([{ question: "Years of C#", answer: "14" }]);
  expect(fs.readFileSync(file, "utf8")).toBe(rows("| When did you start using C#? | 2012 |"));
});

test("a bare host is applied at over https; a local posting has no web address", () => {
  expect(app.applyUrl("jobs.example.com/123")).toBe("https://jobs.example.com/123");
  expect(app.applyUrl("file:///C:/postings/a.pdf")).toBe("");
});
