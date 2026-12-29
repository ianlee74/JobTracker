import { expect, test } from "vitest";
import { XMLValidator } from "fast-xml-parser";
import { quoteArg, taskXml } from "../src/search/windows-task.js";
import { parseSchedule, renderPersonSection, searchBlocker } from "../src/core/search.js";

test("task XML is well-formed and carries the schedule and settings", () => {
  const xml = taskXml({
    personId: 3, personName: "Ann & Co", schedule: { days: [1, 3, 5], time: "07:30" }, maxMinutes: 30,
    command: "C:\\Users\\ann\\AppData\\Local\\Programs\\JobTracker\\JobTracker.exe", args: [], userId: "PC\\ann", now: new Date(2026, 11, 18),
  });
  expect(XMLValidator.validate(xml)).toBe(true);
  expect(xml).toContain("<StartBoundary>2026-12-18T07:30:00</StartBoundary>");
  expect(xml).toContain("<DaysOfWeek><Monday /><Wednesday /><Friday /></DaysOfWeek>");
  expect(xml).toContain("<StartWhenAvailable>true</StartWhenAvailable>");
  expect(xml).toContain("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>");
  expect(xml).toContain("<ExecutionTimeLimit>PT40M</ExecutionTimeLimit>");
  expect(xml).toContain("<LogonType>InteractiveToken</LogonType>");
  expect(xml).toContain("<Arguments>--run-search 3</Arguments>");
  expect(xml).toContain("Ann &amp; Co");
});

test("quotes command-line arguments", () => {
  expect(quoteArg("plain")).toBe("plain");
  expect(quoteArg("C:\\Program Files\\x")).toBe('"C:\\Program Files\\x"');
  expect(quoteArg('say "hi"')).toBe('"say \\"hi\\""');
  expect(quoteArg("C:\\dir with space\\")).toBe('"C:\\dir with space\\\\"');
});

test("schedules are validated", () => {
  expect(parseSchedule('{"days":[5,1,1],"time":"07:00"}')).toEqual({ days: [1, 5], time: "07:00" });
  expect(parseSchedule('{"days":[],"time":"07:00"}')).toBeNull();
  expect(parseSchedule('{"days":[1],"time":"7am"}')).toBeNull();
  expect(parseSchedule("")).toBeNull();
});

test("a search needs a profile or requirements, and renders fixed headings", () => {
  expect(searchBlocker({ name: "Ann" })).toMatch(/no candidate profile/);
  const p = { name: "Ann", search_requirements: "Remote only", search_instructions: "Prefer startups", cover_letter_instructions: "Sound friendly", search_max_jobs: 5 };
  expect(searchBlocker(p)).toBeNull();
  const text = renderPersonSection(p);
  expect(text).toContain("## Hard requirements\n\nRemote only");
  expect(text).toContain("## Special instructions\n\nThese add to the hard requirements");
  expect(text).not.toContain("Candidate profile");
  expect(text).not.toContain("Sound friendly"); // for generated letters only
  expect(text).toContain("at most 5 jobs");
});
