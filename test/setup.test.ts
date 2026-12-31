import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PERSON_STEPS, SETUP_STEPS, applyDraft, firstMissingStep, realName, scheduleLabel } from "../src/renderer/setup.js";
import { normalizeCriteria } from "../src/shared/search-criteria.js";

const generate = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady: async () => true }));
const windowsTask = { installTask: vi.fn(), removeTask: vi.fn() };
vi.mock("../src/search/windows-task.js", () => windowsTask);
const macTask = { installAgent: vi.fn(), removeAgent: vi.fn() };
vi.mock("../src/search/mac-task.js", () => macTask);

/** The modules on a new home of their own: empty, or with the legacy fixture's database. */
async function open(legacy = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-setup-"));
  fs.mkdirSync(path.join(home, "data"));
  if (legacy) fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), path.join(home, "data", "jobtracker.db"));
  process.env.JOBTRACKER_HOME = home;
  process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
  vi.resetModules();
  const db = await import("../src/core/db.js");
  const setup = await import("../src/core/setup.js");
  const config = () => JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
  return { home, db, setup, config };
}

beforeEach(() => {
  delete process.env.JOBTRACKER_NO_FIRST_RUN;
  vi.clearAllMocks();
});

describe("when the wizard is due", () => {
  test("a new database gets it, even one that existed before the first window", async () => {
    const { setup, config } = await open();
    expect(setup.setupState()).toEqual({ status: "pending", step: 0 });
    expect(config().setup).toEqual({ status: "pending", step: 0 });
  });

  test("an upgrade with data never does", async () => {
    const { setup, config } = await open(true);
    expect(setup.isPristine()).toBe(false);
    expect(setup.setupState().status).toBe("done");
    expect(config().setup.status).toBe("done");
  });

  test("any change to the first person, or any record, means it isn't pristine", async () => {
    const { db, setup } = await open();
    const [p] = db.listPeople() as any[];
    for (const [k, v] of [["name", "Sam"], ["email", "sam@example.com"], ["search_avoid", "Agencies"], ["search_criteria", '{"workplace":["remote"]}'], ["resume_path", "C:\\r.docx"]]) {
      const before = (db.getPerson(p.id) as any)[k];
      db.updatePerson(p.id, { [k]: v });
      expect(setup.isPristine(), k).toBe(false);
      db.updatePerson(p.id, { [k]: before });
      expect(setup.isPristine(), k).toBe(true);
    }
    expect(setup.hasNoRecords()).toBe(true);
    db.db.prepare("INSERT INTO companies (name) VALUES ('Initech')").run();
    expect(setup.hasNoRecords()).toBe(false);
    expect(setup.isPristine()).toBe(false);
  });

  test("the decision is made once, and the step and other settings are kept", async () => {
    const { db, setup, config } = await open();
    setup.setupState();
    setup.saveSetup({ step: 2 });
    db.updatePerson((db.listPeople() as any[])[0].id, { name: "Sam" });
    expect(setup.setupState()).toEqual({ status: "pending", step: 2 });
    expect(setup.saveSetup({ status: "done" })).toEqual({ status: "done", step: 2 });
    expect(config().providers).toHaveLength(4);
    expect(() => setup.saveSetup({ step: 9 })).toThrow(/step/);
    expect(setup.LAST_STEP).toBe(SETUP_STEPS.length - 1);
    expect(() => setup.saveSetup({ status: "x" as any })).toThrow(/status/);
  });

  test("JOBTRACKER_NO_FIRST_RUN hides it without deciding", async () => {
    const { home, setup } = await open();
    process.env.JOBTRACKER_NO_FIRST_RUN = "1";
    expect(setup.setupState().status).toBe("done");
    expect(fs.existsSync(path.join(home, "config.json"))).toBe(false);
  });
});

describe("the draft from a resume", () => {
  test("sends the resume, and returns only what a resume can answer", async () => {
    const { home, db } = await open();
    const resume = path.join(home, "resume.md");
    fs.writeFileSync(resume, "# Sam Rivera\nProject coordinator");
    const p = db.updatePerson((db.listPeople() as any[])[0].id, { resume_path: resume });
    generate.mockResolvedValue({ text: 'Here:\n{"search_profile":" Coordinator ","search_roles":["Project coordinator","Planner"],"search_industries":"","area":"Nashville, TN","search_requirements":"Remote"}', provider: "codex" });
    const { draftFromResume } = await import("../src/search/fill-fields.js");
    expect(await draftFromResume(p)).toEqual({ fields: { search_profile: "Coordinator", search_roles: "- Project coordinator\n- Planner", search_industries: "", search_categories: "", area: "Nashville, TN", country: "" }, provider: "codex" });
    expect(generate.mock.calls[0][0].blocks[0].text).toContain("Sam Rivera");
    expect(generate.mock.calls[0][0].web).toBe("none");
    expect((db.getPerson(p.id) as any).search_profile).toBe("");
    // Nothing answered yet, so only the resume is sent; then the answers on screen go with it.
    expect(generate.mock.calls[0][0].blocks).toHaveLength(1);
    await draftFromResume(p, { search_profile: "I plan things", search_avoid: "Agencies", search_criteria: { area: "Antioch, TN" } });
    const sent = generate.mock.calls[1][0];
    for (const t of ["I plan things", "Agencies", "Antioch, TN"]) expect(sent.blocks[1].text).toContain(t);
    expect(sent.system).toContain("improved version");
    generate.mockResolvedValue({ text: "Sorry, no.", provider: "codex" });
    await expect(draftFromResume(p)).rejects.toThrow(/wasn't JSON/);
  });

  test("a file that can't be used says why", async () => {
    const { home } = await open();
    const { resumeProblem } = await import("../src/core/generate.js");
    fs.writeFileSync(path.join(home, "r.md"), "x");
    fs.writeFileSync(path.join(home, "r.png"), "x");
    fs.writeFileSync(path.join(home, "r.docx"), "not a zip");
    expect(await resumeProblem(path.join(home, "r.md"))).toBeNull();
    expect(await resumeProblem(path.join(home, "r.png"))).toMatch(/\.png file/);
    expect(await resumeProblem(path.join(home, "r.docx"))).toMatch(/could not be parsed/);
    expect(await resumeProblem(path.join(home, "gone.md"))).toMatch(/cannot be read/);
  });

  test("fills blanks, and only suggests where there is an answer or the user has typed", () => {
    const blank = { search_profile: "", search_roles: "", search_industries: "", search_categories: "", search_requirements: "", search_criteria: normalizeCriteria(null) };
    const draft = { search_profile: "P", search_roles: "R", area: "Nashville, TN", search_requirements: "Remote" };
    const all = applyDraft(blank, draft, new Set());
    expect(all.value).toEqual({ ...blank, search_profile: "P", search_roles: "R", search_criteria: { ...blank.search_criteria, area: "Nashville, TN" } });
    expect(all.filled).toEqual(["search_profile", "search_roles", "area"]);
    expect(all.suggested).toEqual({});
    const mine = applyDraft({ ...blank, search_roles: "mine", search_profile: "P" }, draft, new Set());
    expect(mine.value.search_roles).toBe("mine");
    expect(mine.suggested).toEqual({ search_roles: "R" });
    const typed = applyDraft(blank, draft, new Set(["search_profile", "area"]));
    expect(typed.filled).toEqual(["search_roles"]);
    expect(typed.suggested).toEqual({ search_profile: "P", area: "Nashville, TN" });
  });

  test("the resume's country is the default, never a change", () => {
    const from = (countries: string[], touched: string[] = []) => applyDraft({ search_criteria: normalizeCriteria({ countries }) }, { country: "CA", area: "Toronto" }, new Set(touched)).value.search_criteria;
    expect(from([])).toMatchObject({ countries: ["CA"], area: "Toronto" });
    expect(from(["US"]).countries).toEqual(["US"]);
    expect(from([], ["country"]).countries).toEqual([]);
  });
});

test("a copy with its own JOBTRACKER_HOME leaves the installed app's scheduled tasks alone", async () => {
  await open();
  const t = await import("../src/search/scheduled-task.js");
  const o = { personId: 1, personName: "Sam", schedule: { days: [1], time: "07:00" }, maxMinutes: 30, command: "x", args: [] };
  await t.removeScheduledTask(1);
  await expect(t.installScheduledTask(o)).rejects.toThrow(/JOBTRACKER_HOME/);
  for (const f of [...Object.values(windowsTask), ...Object.values(macTask)]) expect(f).not.toHaveBeenCalled();
});

test("what the empty Jobs page still offers to set up", () => {
  const p = { name: "Default", resume_path: "", search_profile: "", search_requirements: "" };
  expect(firstMissingStep(undefined, true)).toBeNull();
  expect(firstMissingStep(p, true)).toBe(0);
  expect(firstMissingStep({ ...p, name: "Sam" }, false)).toBe(1);
  expect(firstMissingStep({ ...p, name: "Sam" }, true)).toBe(2);
  expect(firstMissingStep({ ...p, name: "Sam", resume_path: "r" }, true)).toBe(3);
  expect(firstMissingStep({ ...p, name: "Sam", resume_path: "r", search_requirements: "Remote" }, true)).toBeNull();
  expect(firstMissingStep({ ...p, name: "Sam", resume_path: "r", search_criteria: { workplace: ["remote"] } }, true)).toBeNull();
  expect(realName(" Default ")).toBe("");
  // One more person is asked only for their own things, never the AI.
  expect(firstMissingStep({ ...p, name: "Sam" }, false, PERSON_STEPS)).toBe(PERSON_STEPS.indexOf("Resume"));
  expect(firstMissingStep({ ...p, name: "Sam", resume_path: "r" }, false, PERSON_STEPS)).toBe(PERSON_STEPS.indexOf("Job search"));
  expect(firstMissingStep({ ...p, name: "Sam", resume_path: "r", search_requirements: "Remote" }, false, PERSON_STEPS)).toBeNull();
});

test("the schedule's wording", () => {
  expect(scheduleLabel({ days: [1, 2, 3, 4, 5], time: "07:00" }, "en-US").replace(/\s/g, " ")).toBe("on weekdays at 7:00 AM");
  expect(scheduleLabel({ days: [1, 6], time: "18:30" }, "en-US").replace(/\s/g, " ")).toBe("on Mon, Sat at 6:30 PM");
});
