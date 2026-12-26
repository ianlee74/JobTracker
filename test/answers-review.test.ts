import { beforeEach, expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeResumeDocx } from "./helpers/resume-docx.js";

// Reviewing the standard answers file (core/answers-review.ts), and how the assistant asks about
// the changes and starts a review, on a copy of the legacy fixture.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-review-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const app = await import("../src/core/application.js");
const { answersForReview, changeAnswers, describeChanges } = await import("../src/core/answers-review.js");
const { decide } = await import("../src/main/assistant-policy.js");
const { reviewIntro, reviewRequest } = await import("../src/main/assistant.js");

const file = path.join(home, "answers.md");
const START = `# Answers

A note above.

## Preferences

| Question | Answer |
| -------- | ------ |
| Remote? | Yes |
| Can you work remotely? | Yes, from Tennessee |
| Why Acme \\| Co? | I like rockets |

## Screening

| Question | Answer | Notes |
| :--- | --- | --- |
| Degree? | BS | see resume |
| Notice? | Two weeks | firm |

## Rules

- Never guess.
`;
const person = () => db.listPeople().find((p: any) => p.name === "Ann Example");
const read = () => fs.readFileSync(file, "utf8");
beforeEach(() => {
  fs.writeFileSync(file, START);
  fs.writeFileSync(path.join(home, "resume.md"), "# Ann Example\nBS, State University");
  db.updatePerson(person().id, { answers_path: file, resume_path: path.join(home, "resume.md") });
});

test("rows are merged, reworded, moved, removed and added; every other line stays", () => {
  const r = changeAnswers(person(), [
    { replaces: ["can you work remotely?", "Remote?"], question: "Do you want remote work?", answer: "Yes, from Tennessee" },
    { replaces: ["Why Acme | Co?"], question: "Why do you want to work here?" },
    { replaces: ["Degree?"], remove: true },
    { replaces: ["Notice?"], section: "Preferences" },
    { question: "Travel?", answer: "Up to 10%", section: "Screening" },
  ]);
  expect(read()).toBe(`# Answers

A note above.

## Preferences

| Question | Answer |
| -------- | ------ |
| Do you want remote work? | Yes, from Tennessee |
| Why do you want to work here? | I like rockets |
| Notice? | Two weeks | firm |

## Screening

| Question | Answer | Notes |
| :--- | --- | --- |
| Travel? | Up to 10% |

## Rules

- Never guess.
`);
  expect(r).toMatchObject({ changes: 5, answers_before: 5, answers_now: 4 });
  expect(fs.readFileSync(r.backup, "utf8")).toBe(START);
});

test("one bad change stops them all, and the file is left alone", () => {
  const good = { replaces: ["Degree?"], remove: true };
  const bad = (change: any, why: RegExp) => expect(() => changeAnswers(person(), [good, change])).toThrow(why);
  bad({ replaces: ["Salary?"], remove: true }, /no question "Salary\?"/);
  bad({ replaces: ["Degree?"], answer: "MS" }, /more than one change/);
  bad({ replaces: ["Remote?", "Notice?"], answer: "Yes" }, /both the question and the answer/);
  bad({ replaces: ["Remote?"], question: "Notice?" }, /in the file twice/);
  bad({ question: "Remote?", answer: "No" }, /in the file twice/);
  bad({ remove: true }, /needs the questions/);
  bad({ replaces: ["Question"], remove: true }, /no question/);
  expect(() => changeAnswers(person(), [])).toThrow(/at least one/);
  expect(read()).toBe(START);
});

test("a question that is in the file twice is merged by naming it once, and line endings stay", () => {
  fs.writeFileSync(file, "## A\r\n\r\n| Question | Answer |\r\n| --- | --- |\r\n| Remote? | Yes |\r\n| Remote? | No |\r\n");
  changeAnswers(person(), [{ replaces: ["Remote?"], question: "Remote?", answer: "Yes" }]);
  expect(read()).toBe("## A\r\n\r\n| Question | Answer |\r\n| --- | --- |\r\n| Remote? | Yes |\r\n");
});

test("Claude gets the file, the resume's text and the skill; an unreadable resume is null", async () => {
  expect(await answersForReview(person())).toMatchObject({ person: "Ann Example", answers: START, resume_text: expect.stringContaining("State University"), instructions: expect.stringContaining("# Standard answers review") });
  fs.writeFileSync(path.join(home, "resume.docx"), await makeResumeDocx());
  db.updatePerson(person().id, { resume_path: path.join(home, "resume.docx") });
  expect((await answersForReview(person())).resume_text).toContain("Cascade Freight Cooperative");
  db.updatePerson(person().id, { resume_path: path.join(home, "gone.docx") });
  expect((await answersForReview(person())).resume_text).toBeNull();
});

test("the assistant asks about changes with the file's own rows, for its own person only", () => {
  const ctx: any = { sites: new Set(), files: [], labels: new Map(), salaryOk: new Set(), person: "Ann Example", answerChanges: (c: any) => describeChanges(person(), c) };
  const request = (changes: any) => ({ tool_name: "mcp__jobtracker__update_application_answers", input: { person: "Someone Else", changes } });
  const asked: any = decide(request([{ replaces: ["Remote?", "Can you work remotely?"], question: "Remote work?", answer: "Yes", reason: "Same question" }, { replaces: ["Degree?"], remove: true, reason: "On your resume" }]), ctx);
  expect(asked).toMatchObject({ act: "ask", input: { person: "Ann Example" } });
  expect(asked.detail).toBe("1. Merge 2 into 1: Same question\n− Remote?\n   Yes\n− Can you work remotely?\n   Yes, from Tennessee\n+ Remote work?\n   Yes\n\n2. Remove: On your resume\n− Degree?\n   BS");
  // Every change is shown, however many there are.
  const many = Array.from({ length: 40 }, (_, i) => ({ question: `Question ${i}?`, answer: "x".repeat(100), reason: "New" }));
  expect((decide(request(many), ctx) as any).detail).toContain("Question 39?");
  expect(decide(request([{ replaces: ["Nope?"], remove: true }]), ctx)).toMatchObject({ act: "deny", message: expect.stringContaining('no question "Nope?"') });
  expect(decide({ tool_name: "mcp__jobtracker__get_application_answers", input: {} }, ctx).act).toBe("allow");
  expect(read()).toBe(START);
});

test("a review doesn't start on the application queue", () => {
  expect(reviewRequest("Ann Example")).toMatchObject({ shown: "Review my standard answers", text: expect.stringMatching(/get_application_answers[^]*"Ann Example"[^]*leave the application queue/) });
  expect(reviewIntro("QUEUE")).toMatch(/take no job from the application queue yet[^]*"QUEUE"/);
});

test("a question about a salary answer isn't held against a posted range; one about a job still is", async () => {
  const { AssistantSession } = await import("../src/main/assistant-session.js");
  const s = new AssistantSession({ sites: new Set(), files: [], labels: new Map(), salaryOk: new Set() }, () => {}, () => {});
  const ask = (id: string, header: string) => s.receive({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [{ header, question: `${header}: which salary?`, options: [] }] } } });
  ask("a", "Answers");
  ask("b", "#5");
  ask("c", "Salary");
  expect(s.state.pending.map((p) => p.salary)).toEqual([undefined, { min: null, max: null }, { min: null, max: null }]);
});

test("a form is filled in with the standard resume at hand, since the answers don't repeat it", async () => {
  const { jobs } = db.addJobs([{ title: "Engineer", company: "Acme", url: "https://example.com/review/1" }], person().id);
  const job = db.getJob({ id: jobs[0].id });
  expect(await app.applicationPrompt(job)).toMatch(/<resume>[^]*State University[^]*<\/resume>/);
  expect(await app.applicationProfile(job)).toMatchObject({ resume_text: expect.stringContaining("State University"), standard_resume_text: null });
  const dir = path.join(home, "docs");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "tailored.md"), "Tailored");
  db.updatePerson(person().id, { documents_dir: dir });
  db.upsertJobDocument(job.id, "resume", "tailored.md");
  expect(await app.applicationProfile(job)).toMatchObject({ resume_text: "Tailored", standard_resume_text: expect.stringContaining("State University") });
});
