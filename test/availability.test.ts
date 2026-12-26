import { afterEach, beforeEach, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The check that a job is still open before documents are written or an application is started
// (core/availability.ts), on a copy of the legacy fixture with the AI provider and the web faked.
const generate = vi.fn();
const aiReady = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady }));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-avail-"));
fs.mkdirSync(path.join(home, "data"));
fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");

const db = await import("../src/core/db.js");
const av = await import("../src/core/availability.js");
const gen = await import("../src/core/generate.js");
const q = await import("../src/core/queue.js");

const ann = db.listPeople().find((p: any) => p.name === "Ann Example");
const resume = path.join(home, "resume.md");
fs.writeFileSync(resume, "# Ann Example");
db.updatePerson(ann.id, { resume_path: resume, documents_dir: path.join(home, "out") });

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
let n = 0;
/** A job whose posting was last known open this many hours ago. */
function addJob(hours: number, fields = {}) {
  n++;
  const id = db.addJobs([{ title: `Role ${n}`, company: "Acme", url: `https://example.com/a/${n}`, ...fields }], ann.id).jobs[0].id;
  db.db.prepare("UPDATE jobs SET availability_checked_at = ? WHERE id = ?").run(ago(hours), id);
  return id;
}
const job = (id: number) => db.getJob({ id });
const says = (status: string, reason = "") => generate.mockResolvedValue({ text: JSON.stringify({ status, reason }) });
const page = (status: number, html = "") => vi.stubGlobal("fetch", vi.fn(async () => new Response(html, { status })));

beforeEach(() => {
  vi.resetAllMocks();
  aiReady.mockResolvedValue(true);
  page(200, "");
  q.clearQueue(ann.id);
});
afterEach(() => vi.unstubAllGlobals());

test("a job is due for a check 12 hours after the last one, unless it is past applying", () => {
  expect(av.checkDue(job(addJob(11.9)))).toBe(false);
  expect(av.checkDue(job(addJob(12.1)))).toBe(true);
  expect(av.checkDue(job(addJob(100, { status: "Applied" })))).toBe(false);
  // Adding a job counts as seeing its posting, unless it was found on an earlier day.
  const [fresh, old] = db.addJobs([
    { title: "Fresh", company: "Acme", url: "https://example.com/fresh" },
    { title: "Old", company: "Acme", url: "https://example.com/old", date_found: "2026-01-01" },
  ], ann.id).jobs;
  expect([fresh, old].map((j: any) => av.checkDue(j))).toEqual([false, true]);
  // Jobs from before the column existed count from when they were added.
  const legacy = db.listJobs({ personId: ann.id }).find((j: any) => j.title === "Senior Backend Engineer");
  expect(legacy.availability_checked_at).toBe(legacy.created_at);
});

test("no documents are written for a job that has closed", async () => {
  const id = addJob(13);
  says("closed", "The page says the position has been filled.");
  await expect(gen.generateJobDocuments({ id })).rejects.toThrow(/no longer available: The page says the position has been filled\. If it is still open/);
  expect(generate).toHaveBeenCalledTimes(1); // the check, and no document
  expect(job(id)).toMatchObject({ status: "No Longer Available", availability_note: "The page says the position has been filled." });
  expect(db.listJobDocuments(id)).toEqual([]);

  // Still closed on a second try, without looking again.
  await expect(gen.generateJobDocuments({ id })).rejects.toThrow(/no longer available/);
  expect(generate).toHaveBeenCalledTimes(1);

  // Setting it back says it is open after all.
  db.updateJob({ id }, { status: "Interested" });
  expect(job(id).availability_note).toBe("");
  expect(av.checkDue(job(id))).toBe(false);
});

test("an open job is checked once in 12 hours; a new address is checked again", async () => {
  const id = addJob(13);
  says("open");
  await Promise.all([av.ensureAvailable(job(id)), av.ensureAvailable(job(id))]);
  await av.ensureAvailable(job(id));
  expect(generate).toHaveBeenCalledTimes(1);
  expect(job(id).status).toBe("new");
  db.updateJob({ id }, { url: "https://example.com/moved" });
  await av.ensureAvailable(job(id));
  expect(generate).toHaveBeenCalledTimes(2);
});

test("an unclear answer lets the work go on, says so on the job and is checked again next time", async () => {
  const id = addJob(13);
  says("unknown", "The site wants a sign-in.");
  await av.ensureAvailable(job(id));
  expect(job(id)).toMatchObject({ status: "new", availability_note: "The site wants a sign-in." });
  expect(av.checkDue(job(id))).toBe(true);
  generate.mockResolvedValue({ text: "I think it is closed." });
  expect(await av.checkAvailability(job(id))).toMatchObject({ status: "unknown" });
  const file = addJob(13, { url: "file:///C:/posting.pdf" });
  expect(await av.checkAvailability(job(file))).toMatchObject({ status: "unknown", note: expect.stringMatching(/saved file/) });
});

test("without a working AI provider the page itself is judged", async () => {
  aiReady.mockResolvedValue(false);
  const id = addJob(13);
  page(404);
  expect(await av.checkAvailability(job(id))).toMatchObject({ status: "closed" });
  expect(generate).not.toHaveBeenCalled();

  const read = (status: number, text: string) => av.pageVerdict({ status, text }, "Data Engineer").status;
  expect(read(200, "Data Engineer at Acme. Apply now")).toBe("open");
  expect(read(200, "Data Engineer. No longer accepting applications")).toBe("closed");
  expect(read(200, "This position has been filled")).toBe("closed");
  expect(read(200, "Careers at Acme")).toBe("unknown");
  expect(read(403, "")).toBe("unknown");
  expect(read(0, "")).toBe("unknown");

  // A provider that fails is the same as none.
  aiReady.mockResolvedValue(true);
  generate.mockRejectedValue(new Error("usage limit"));
  page(200, "<script>'position has been closed'</script><h1>Role X</h1>");
  expect(await av.checkAvailability(job(addJob(13, { title: "Role X" })))).toMatchObject({ status: "open" });
});

test("a status the person set during the check is kept", async () => {
  const id = addJob(13);
  generate.mockImplementation(async () => {
    db.updateJob({ id }, { status: "Applied" });
    return { text: '{"status":"closed","reason":"Gone."}' };
  });
  await av.checkAvailability(job(id));
  expect(job(id).status).toBe("Applied");
});

test("the queue passes over a job that has closed, and never checks one already being filled in", async () => {
  const [a, b, c] = [addJob(13), addJob(1), addJob(13)];
  q.enqueueApplications(ann.id, [a, b, c]);
  says("closed", "Job not found.");
  expect(await q.nextApplication(ann.id)).toMatchObject({ job: { id: b }, closed: [{ job_id: a, reason: "Job not found." }] });
  expect(q.listQueue(ann.id)[0]).toMatchObject({ job_id: a, status: "skipped", note: "Job not found." });
  expect(job(a).status).toBe("No Longer Available");

  // Its form has been open since yesterday.
  db.db.prepare("UPDATE jobs SET availability_checked_at = ? WHERE id = ?").run(ago(30), b);
  expect(await q.nextApplication(ann.id)).toMatchObject({ resumed: true, job: { id: b } });
  expect(generate).toHaveBeenCalledTimes(1);
  q.finishApplication(b, "ready", { proposed_salary: null });

  await expect(q.nextApplication(ann.id, c)).rejects.toThrow(/no longer available/);
  q.finishApplication(b, "applied");
  expect(await q.nextApplication(ann.id)).toMatchObject({ done: true });
});
