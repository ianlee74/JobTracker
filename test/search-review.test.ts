import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyChanges, cleanRecommendations, describeChange } from "../src/shared/search-review.js";
import { normalizeCriteria } from "../src/shared/search-criteria.js";

const generate = vi.fn();
vi.mock("../src/providers/index.js", () => ({ generate, aiReady: async () => true }));
beforeEach(() => vi.clearAllMocks());

const value = {
  search_roles: "- Support manager\n- Field technician\n- Trainer",
  search_avoid: "",
  search_criteria: normalizeCriteria({ workplace: ["remote"], salary_min: 90000, benefits: { pto: "must" } }),
  search_max_jobs: 10,
};

describe("applying a change", () => {
  const roles = (find: string, replace: string) => applyChanges(value, [{ field: "search_roles", find, replace }])?.search_roles;

  test("text is replaced, added or removed with its line", () => {
    expect(roles("Field technician", "Remote $& technician")).toBe("- Support manager\n- Remote $& technician\n- Trainer");
    expect(roles("Field technician", "")).toBe("- Support manager\n- Trainer");
    expect(roles("- Support manager", "")).toBe("- Field technician\n- Trainer");
    expect(roles("- Trainer", "")).toBe("- Support manager\n- Field technician");
    expect(roles("", "- Coach")).toBe(`${value.search_roles}\n- Coach`);
    expect(applyChanges(value, [{ field: "search_avoid", find: "", replace: "- Agencies" }]).search_avoid).toBe("- Agencies");
    expect(applyChanges({ ...value, search_roles: "- A\r\n- B" }, [{ field: "search_roles", find: "- A\n- B", replace: "- C" }]).search_roles).toBe("- C");
  });

  test("text that is missing, or there twice, changes nothing", () => {
    expect(roles("Plumber", "x")).toBeUndefined();
    expect(roles("- ", "x")).toBeUndefined();
    expect(roles("Trainer", "Trainer")).toBeUndefined();
  });

  test("structured answers take only valid values, and the rest of the form stays", () => {
    const set = (field: string, v: unknown) => applyChanges(value, [{ field, value: v }]);
    expect(set("workplace", ["remote", "hybrid"])).toMatchObject({ search_max_jobs: 10, search_criteria: { workplace: ["remote", "hybrid"], salary_min: 90000 } });
    expect(set("benefits.pto", "nice").search_criteria.benefits).toMatchObject({ pto: "nice", health: "" });
    expect(set("salary_min", null).search_criteria.salary_min).toBeNull();
    expect(set("countries", ["US"]).search_criteria.countries).toEqual(["US"]);
    for (const [f, v] of [["workplace", ["moon"]], ["workplace", "remote"], ["salary_min", "lots"], ["salary_period", "month"], ["benefits.pto", "maybe"], ["benefits.gym", "must"], ["travel", "30"], ["extras", [{ text: "Gym" }]], ["search_max_jobs", 5], ["benefits", {}]] as const) {
      expect(set(f, v), `${f} ${JSON.stringify(v)}`).toBeNull();
    }
  });

  test("an answer changed since the analysis isn't overwritten, but others still apply", () => {
    const now = { ...value, search_criteria: { ...value.search_criteria, workplace: ["hybrid"] } };
    expect(applyChanges(now, [{ field: "workplace", value: [] }], value)).toBeNull();
    expect(applyChanges(now, [{ field: "salary_min", value: 80000 }], value).search_criteria).toMatchObject({ workplace: ["hybrid"], salary_min: 80000 });
    // Two fixes to one text answer both hold.
    const one = applyChanges(value, [{ field: "search_roles", find: "Trainer", replace: "Coach" }], value);
    expect(applyChanges(one, [{ field: "search_roles", find: "Field technician", replace: "" }], value).search_roles).toBe("- Support manager\n- Coach");
  });

  test("changes read as before and after", () => {
    expect(describeChange({ field: "salary_min", value: 80000 }, value)).toEqual({ label: "Minimum pay", before: "$90,000 a year", after: "$80,000 a year" });
    expect(describeChange({ field: "workplace", value: [] }, value)).toEqual({ label: "Work arrangement", before: "Remote", after: "Any" });
  });
});

test("an option that can't be made in full is dropped, and its recommendation stays", () => {
  const good = { label: "Allow on-site", changes: [{ field: "workplace", value: ["remote", "onsite"] }] };
  const bad = { label: "Half", changes: [...good.changes, { field: "search_roles", find: "Plumber", replace: "" }] };
  const out = cleanRecommendations([{ title: "A", why: "b", source: "resume", options: [bad, good, { label: "Empty", changes: [] }] }, { title: "C" }, { why: "no title" }, null], value);
  expect(out).toEqual([{ title: "A", why: "b", source: "resume", options: [good] }, { title: "C", why: "", source: "answers", options: [] }]);
});

test("the analysis sends the answers on screen with the resume, and saves nothing", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-review-"));
  process.env.JOBTRACKER_HOME = home;
  process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
  vi.resetModules();
  const db = await import("../src/core/db.js");
  const { analyzeSearch } = await import("../src/search/analyze.js");
  const p = db.updatePerson((db.listPeople() as any[])[0].id, { search_profile: "Saved profile" });
  generate.mockResolvedValue({ text: '{"recommendations":[]}', provider: "codex" });

  expect(await analyzeSearch(p, value)).toEqual({ recommendations: [], resume_checked: false, provider: "codex" });
  expect(generate.mock.calls[0][0].blocks).toHaveLength(1);
  const resume = path.join(home, "resume.md");
  fs.writeFileSync(resume, "# Sam Rivera\nProject coordinator");
  expect((await analyzeSearch({ ...p, resume_path: resume }, value)).resume_checked).toBe(true);
  const [first, second] = generate.mock.calls[1][0].blocks;
  expect(first.text).toContain("Sam Rivera");
  for (const t of ["Field technician", "Fully remote only"]) expect(second.text).toContain(t);
  expect(second.text).not.toContain("Saved profile");
  expect((db.getPerson(p.id) as any).search_roles).toBe("");

  // Neither a missing resume nor an odd answer may read as "nothing conflicts".
  await expect(analyzeSearch({ ...p, resume_path: path.join(home, "gone.md") }, value)).rejects.toThrow(/resume/);
  generate.mockResolvedValue({ text: "{}", provider: "codex" });
  await expect(analyzeSearch(p, value)).rejects.toThrow(/no list/);
  await expect(analyzeSearch(p, {})).rejects.toThrow(/no answers/);
});
