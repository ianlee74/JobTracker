import { beforeEach, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Job summaries (core/summary.ts), on a copy of the legacy fixture with the AI provider faked.
const generate = vi.fn();
const aiReady = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady }));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-summary-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const s = await import("../src/core/summary.js");

const person = (name: string) => db.listPeople().find((p: any) => p.name === name);
const ann = person("Ann Example");
const resume = path.join(home, "resume.md");
fs.writeFileSync(resume, "# Ann Example, Rust developer");
db.updatePerson(ann.id, { resume_path: resume, search_profile: "Backend engineer in Nashville", search_criteria: { travel: "10" }, search_requirements: "No clearance" });

const reply = { readable: true, problem: "", summary: "Builds  billing.", expectations: ["- On-call weekly", "On-call weekly", "Needs Go"], work_mode: "on site", travel: "Up to 25%", skills: ["go", "Rust, Tokio", "Go"] };
const says = (o: object) => generate.mockResolvedValue({ text: "```json\n" + JSON.stringify(o) + "\n```" });
let n = 0;
const addJob = (fields = {}, owner = ann.id) => db.addJobs([{ title: `Role ${++n}`, company: "Acme", url: `https://example.com/s/${n}`, status: "Interested", ...fields }], owner).jobs[0].id;

beforeEach(() => {
  vi.resetAllMocks();
  aiReady.mockResolvedValue(true);
  says(reply);
  db.db.exec("DELETE FROM jobs");
});

test("reads the posting against the person's profile and resume, and saves only the summary fields", async () => {
  const id = addJob({ fit: "Good match", note: "mine" });
  const job = await s.summarizeJob(id);
  expect(job).toMatchObject({ summary: "Builds billing.", expectations: "On-call weekly\nNeeds Go", work_mode: "On-site", travel: "Up to 25%", posting_skills: "go\nRust/Tokio", fit: "Good match", note: "mine", status: "Interested" });
  const req = generate.mock.calls[0]![0];
  expect(req.instruction).toContain("Backend engineer in Nashville");
  expect(req.instruction).toContain("- Travel of no more than 10%\nNo clearance");
  expect(JSON.stringify(req.blocks)).toContain("Rust developer");
  expect(req.web).toBe("search");
});

test("a posting that can't be read changes nothing", async () => {
  const id = addJob({ summary: "Old", work_mode: "Remote" });
  says({ readable: false, problem: "The site wants a sign-in." });
  await expect(s.summarizeJob(id)).rejects.toThrow("The site wants a sign-in.");
  generate.mockResolvedValue({ text: "Sorry" });
  await expect(s.summarizeJob(id)).rejects.toThrow(/expected format/);
  await expect(s.summarizeJob(addJob({ url: pathToFileURL(path.join(home, "missing.md")).href }))).rejects.toThrow(/cannot be read/);
  expect(db.getJob({ id })).toMatchObject({ summary: "Old", work_mode: "Remote" });
});

test("a job pointed at another posting meanwhile isn't given the old one's summary", async () => {
  const id = addJob();
  generate.mockImplementation(async () => {
    db.updateJob({ id }, { url: "https://example.com/other" });
    return { text: JSON.stringify(reply) };
  });
  await expect(s.summarizeJob(id)).rejects.toThrow(/changed/);
  expect(db.getJob({ id }).summary).toBe("");
});

test("works through a status a few jobs per call, passing over ones that have a summary", async () => {
  const ids = [1, 2, 3, 4].map(() => addJob());
  addJob({ summary: "Has one" });
  addJob({ status: "new" });
  addJob({}, person("Bob Example").id);
  generate.mockResolvedValueOnce({ text: JSON.stringify({ readable: false, problem: "Gone." }) });
  const first = await s.summarizeJobs({ personId: ann.id, status: ["Interested"] });
  expect([first.summarized.length, first.failed.length, first.already_had_one]).toEqual([2, 1, 1]);
  expect(first.failed[0].reason).toBe("Gone.");
  expect(first.remaining_job_ids).toEqual([ids[3]]);
  const second = await s.summarizeJobs({ personId: ann.id, jobIds: first.remaining_job_ids });
  expect(second).toMatchObject({ remaining_job_ids: [], summarized: [{ id: ids[3] }] });
  expect(await s.summarizeJobs({ personId: ann.id, jobIds: [ids[3]!], refresh: true })).toMatchObject({ summarized: [{ id: ids[3] }] });
});

test("refuses another person's job, no selection, and no AI", async () => {
  const bobs = addJob({}, person("Bob Example").id);
  await expect(s.summarizeJobs({ personId: ann.id, jobIds: [bobs] })).rejects.toThrow(/for this person/);
  await expect(s.summarizeJobs({ personId: ann.id })).rejects.toThrow(/Say which jobs/);
  aiReady.mockResolvedValue(false);
  await expect(s.summarizeJobs({ jobIds: [bobs] })).rejects.toThrow(/AI isn't configured/);
  expect(generate).not.toHaveBeenCalled();
});
