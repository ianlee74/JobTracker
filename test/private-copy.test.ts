import { afterEach, beforeEach, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrivateCopyError, packageOf, prepareHome } from "../src/core/private-copy.js";

// Windows' private AppData for packaged apps, simulated by the resolved path it reports.
const win = "C:\\Users\\a\\AppData\\Local";
const PRIVATE = `${win}\\Packages\\Claude_x\\LocalCache\\Local\\JobTracker\\data\\jobtracker.db`;
let base: string;
beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "jt-private-"));
  vi.stubEnv("JOBTRACKER_HOME", "");
  vi.stubEnv("JOBTRACKER_DATA_DIR", "");
  vi.stubEnv("LOCALAPPDATA", base);
  vi.stubEnv("XDG_DATA_HOME", base);
  vi.spyOn(os, "homedir").mockReturnValue(base);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

test("a private path names its app; ordinary paths don't", () => {
  expect(packageOf(PRIVATE)).toBe("Claude_x");
  expect(packageOf(`${win}\\JobTracker\\data\\jobtracker.db`)).toBeNull();
  expect(packageOf("")).toBeNull();
});

test("the real home is created and accepted", () => {
  prepareHome();
  prepareHome((p) => p);
});

test("a private database is refused, with the folder to move", () => {
  prepareHome();
  const refused = () => prepareHome((p) => (p.endsWith("jobtracker.db") ? PRIVATE : p));
  expect(refused).toThrow(PrivateCopyError);
  expect(refused).toThrow(`${win}\\Packages\\Claude_x\\LocalCache\\Local\\JobTracker`);
});

test("a home that would be private is not left behind", () => {
  const seen: string[] = [];
  expect(() => prepareHome((p) => { if (p.endsWith("jobtracker.db")) return ""; seen.push(p); return PRIVATE; })).toThrow(/Start menu/);
  expect(fs.existsSync(seen[0]!)).toBe(false);
});

test("a chosen location is always used", () => {
  vi.stubEnv("JOBTRACKER_HOME", path.join(base, "chosen"));
  prepareHome(() => PRIVATE);
});
