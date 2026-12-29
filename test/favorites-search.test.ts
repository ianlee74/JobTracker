import { afterAll, beforeAll, expect, test } from "vitest";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Upgrades a database that still has "Companies to check" text, then checks what a run is told.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jt-fav-"));
const TEXT = "- acme corp\n- Microsoft, GitHub\n- Contoso: remote roles only\n- Passed Co\n- any airline hiring in Tennessee";
let core: typeof import("../src/core/db.js");
let search: typeof import("../src/core/search.js");
let ann: any;

beforeAll(async () => {
  const file = path.join(dir, "jobtracker.db");
  fs.copyFileSync(path.resolve("test/fixtures/legacy/jobtracker.db"), file);
  process.env.JOBTRACKER_DATA_DIR = dir;
  const old = new DatabaseSync(file);
  old.exec("ALTER TABLE people ADD COLUMN search_companies TEXT NOT NULL DEFAULT ''");
  old.prepare("UPDATE people SET search_companies = ? WHERE name = 'Ann Example'").run(TEXT);
  old.prepare("UPDATE people SET search_companies = 'microsoft' WHERE name = 'Bob Example'").run();
  old.exec("CREATE TABLE IF NOT EXISTS company_flags (company TEXT NOT NULL, person_id INTEGER NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, not_interested INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT '', PRIMARY KEY (company, person_id))");
  old.exec("INSERT INTO companies (name) VALUES ('Passed Co')");
  old.exec("INSERT INTO company_flags (company, person_id, not_interested) SELECT 'Passed Co', id, 1 FROM people WHERE name = 'Ann Example'");
  old.close();
  core = await import("../src/core/db.js");
  search = await import("../src/core/search.js");
  ann = core.listPeople().find((p: any) => p.name === "Ann Example");
});
afterAll(() => core.db.close());

test("the upgrade adds the listed companies as favorites and keeps the rest of the text", () => {
  expect(core.favoriteCompanies(ann.id).map((c) => c.name)).toEqual(expect.arrayContaining(["Acme Corp", "Contoso", "GitHub", "Microsoft"]));
  expect(core.listCompanies({}).map((c) => c.name)).toContain("Microsoft");
  expect(core.getCompany("Passed Co", { personId: ann.id })).toMatchObject({ favorite: 0, not_interested: 1 });
  expect(ann.search_companies).toBe("");
  expect(ann.search_instructions).toMatch(/^Remote backend roles, \$150k\+/);
  expect(ann.search_instructions).toContain("- Contoso: remote roles only\n- any airline hiring in Tennessee");
  expect(ann.search_instructions).not.toContain("Microsoft");
  const bob: any = core.listPeople().find((p: any) => p.name === "Bob Example");
  expect(core.favoriteCompanies(bob.id).map((c) => c.name)).toContain("Microsoft");
  const saved: any = core.db.prepare("SELECT value FROM settings WHERE key = 'migration.companies_to_check'").get();
  expect(JSON.parse(saved.value)).toContainEqual({ person_id: ann.id, text: TEXT });
});

test("a run is told to search favorites first, with their job boards", () => {
  core.addCompanyJobBoards("Microsoft", ["https://careers.example/microsoft"]);
  const text = search.renderPersonSection(core.getPerson(ann.id));
  expect(text).toContain("## Favorite companies (search these first, every run)");
  expect(text).toContain("- Microsoft: https://careers.example/microsoft");
  expect(text).toContain("- GitHub: no job board saved");
  expect(text).not.toContain("Passed Co");
  expect(search.searchConfig(core.getPerson(ann.id)).favorite_companies.length).toBeGreaterThan(3);
  expect(search.renderPersonSection({ name: "New" })).not.toContain("Favorite companies");
});

test("tells names from notes", () => {
  const split = (t: string) => core.splitCompaniesToCheck(t, new Map([["johnson and johnson", "Johnson and Johnson"]]));
  expect(split("Acme, Inc.\neBay\n3M; Bank of America")).toEqual({ names: ["Acme Inc.", "eBay", "3M", "Bank of America"], rest: [] });
  expect(split("Johnson and Johnson")).toEqual({ names: ["Johnson and Johnson"], rest: [] });
  expect(split("Airlines: Delta, Southwest")).toEqual({ names: ["Delta", "Southwest"], rest: ["Airlines: Delta, Southwest"] });
  expect(split("Delta, Southwest, any other airline").names).toEqual(["Delta", "Southwest"]);
  expect(split("Microsoft - https://careers.microsoft.com")).toEqual({ names: ["Microsoft"], rest: ["Microsoft - https://careers.microsoft.com"] });
  for (const note of ["Airlines:", "Look for hospitality employers near Nashville", "Check local startups"]) expect(split(note)).toEqual({ names: [], rest: [note] });
});
