import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { criteriaLines, hasSearchBasics, normalizeCriteria, serializeCriteria } from "../src/shared/search-criteria.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-criteria-"));
fs.mkdirSync(path.join(home, "data"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
const db = await import("../src/core/db.js");
const search = await import("../src/core/search.js");
const { createMcpServer } = await import("../src/core/mcp-tools.js");

const lines = (c: any) => criteriaLines(normalizeCriteria(c));

test("nothing answered is stored as blank, and bad values are dropped", () => {
  for (const v of [null, "", "{oops", {}, [], normalizeCriteria(null), { salary_min: -5, workplace: "remote", extras: [{ text: "  " }], travel: "99" }]) {
    expect(serializeCriteria(v)).toBe("");
  }
  const c = normalizeCriteria({ workplace: ["onsite", "moon", "remote"], salary_min: "150000", benefits: { health: "must", pto: "maybe" }, extras: [{ text: " Gym\n " }] });
  expect(c.workplace).toEqual(["remote", "onsite"]);
  expect(c.salary_min).toBe(150000);
  expect(c.benefits).toMatchObject({ health: "must", pto: "" });
  expect(c.extras).toEqual([{ text: "Gym", level: "must" }]);
  expect(normalizeCriteria(serializeCriteria(c))).toEqual(c);
});

test("how each answer reads to the search", () => {
  expect(lines({ workplace: ["remote"], area: "Nashville, TN" }).must).toEqual(["Fully remote only", "Remote jobs must be open to someone living in Nashville, TN"]);
  expect(lines({ workplace: ["hybrid", "onsite"], area: "Nashville, TN", distance: 30 }).must).toEqual(["Work arrangement: hybrid or on-site", "Hybrid or on-site work must be within 30 miles of Nashville, TN"]);
  expect(lines({ area: "Nashville, TN" }).must).toHaveLength(2);
  expect(lines({ salary_min: 22.5, salary_period: "hour", salary_unlisted: "skip" }).must).toEqual(["Pay of at least $22.50 an hour. Skip a posting that doesn't state its pay"]);
  expect(lines({ salary_min: 150000 }).must[0]).toMatch(/^Pay of at least \$150,000 a year\. .*flag its salary as unconfirmed$/);
  expect(lines({ employment: ["full-time"], travel: "none" }).must).toEqual(["No travel", "Employment type: full-time only"]);
  expect(lines({ benefits: { health: "must", pto: "nice" }, extras: [{ text: "Tuition help", level: "nice" }] })).toEqual({ must: ["Health insurance"], nice: ["Paid time off", "Tuition help"] });
});

test("countries: codes or names, and the commute covers only the home one", () => {
  expect(normalizeCriteria({ countries: ["us", "United States", "UK", "Narnia", 3] }).countries).toEqual(["US", "GB"]);
  expect(lines({ countries: ["US"], area: "Nashville, TN", workplace: ["onsite"] }).must).toEqual(["Work arrangement: on-site", "Country of work: United States only", "Hybrid or on-site work must be in or near Nashville, TN"]);
  expect(lines({ countries: ["US", "GB"], area: "Nashville, TN", workplace: ["onsite"], distance: 30 }).must.slice(1)).toEqual(["Country of work: United States or United Kingdom", "Hybrid or on-site work in the same country as Nashville, TN must be within 30 miles of it. In the other countries above it may be anywhere"]);
  // The default country alone is not a search.
  expect(hasSearchBasics({ search_criteria: { countries: ["US"] } })).toBe(false);
});

test("the search prompt joins them with the free-text requirements, and they are enough to search", () => {
  const [p] = db.listPeople() as any[];
  expect(search.searchBlocker(p)).toMatch(/no candidate profile or requirements/);
  let person: any = db.updatePerson(p.id, { search_criteria: { workplace: ["remote"], benefits: { health: "must", match: "nice" } } });
  expect(search.searchBlocker(person)).toBeNull();
  expect(hasSearchBasics(person)).toBe(true);
  person = db.updatePerson(p.id, { search_requirements: "No on-call" });
  const text = search.renderPersonSection(person);
  expect(text).toMatch(/## Hard requirements\n\n- Fully remote only\n- Health insurance\n\n[^\n]+\n\nNo on-call\n\n## Nice to have/);
  expect(text).toContain("- Employer match on retirement savings");
  // Free text alone reads as it did before there were structured answers.
  person = db.updatePerson(p.id, { search_criteria: {} });
  expect(person.search_criteria).toBe("");
  expect(search.renderPersonSection(person)).toContain("## Hard requirements\n\nNo on-call\n\n## Selection policy");
});

test("update_person changes only the requirements it names", async () => {
  const [p] = db.listPeople() as any[];
  db.updatePerson(p.id, { search_criteria: { workplace: ["remote"], salary_min: 150000, benefits: { health: "must" } } });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([createMcpServer().connect(a), client.connect(b)]);
  const r: any = await client.callTool({ name: "update_person", arguments: { person: p.name, search_criteria: { salary_min: 160000, benefits: { pto: "nice" } } } });
  expect(r.isError, r.content?.[0]?.text).toBeFalsy();
  expect(normalizeCriteria((db.getPerson(p.id) as any).search_criteria)).toMatchObject({ workplace: ["remote"], salary_min: 160000, benefits: { health: "must", pto: "nice" } });
  await client.close();
});
