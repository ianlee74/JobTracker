import { expect, test } from "vitest";
import { XMLValidator } from "fast-xml-parser";
import { agentFile, agentLabel, agentPlist } from "../src/search/mac-task.js";
import { macPathExtras, mergePath } from "../src/providers/programs.js";

test("launch agent plist is well-formed and carries the schedule and command", () => {
  const xml = agentPlist({
    personId: 3, schedule: { days: [1, 3, 7], time: "07:05" },
    command: "/Applications/JobTracker.app/Contents/MacOS/JobTracker", args: ["--flag & more"],
  });
  expect(XMLValidator.validate(xml)).toBe(true);
  expect(xml).toContain("<string>com.ianlee74.jobtracker.search-3</string>");
  // Monday, Wednesday and Sunday in launchd's Sunday = 0 numbering.
  expect([...xml.matchAll(/<key>Weekday<\/key><integer>(\d)<\/integer>/g)].map((m) => m[1])).toEqual(["1", "3", "0"]);
  expect(xml.match(/<key>Hour<\/key><integer>7<\/integer>/g)).toHaveLength(3);
  expect(xml.match(/<key>Minute<\/key><integer>5<\/integer>/g)).toHaveLength(3);
  expect(xml).toContain(
    "<string>/Applications/JobTracker.app/Contents/MacOS/JobTracker</string>\n    <string>--flag &amp; more</string>\n    <string>--run-search</string>\n    <string>3</string>",
  );
});

test("launch agents live in the user's LaunchAgents folder", () => {
  expect(agentLabel(12)).toBe("com.ianlee74.jobtracker.search-12");
  expect(agentFile(12, "/Users/ann").replace(/\\/g, "/")).toBe("/Users/ann/Library/LaunchAgents/com.ianlee74.jobtracker.search-12.plist");
});

test("PATH values merge without duplicates, keeping the first", () => {
  const d = process.platform === "win32" ? ";" : ":";
  expect(mergePath([["/a", "/b"].join(d), ["/b", "", "/c"].join(d)], false)).toBe(["/a", "/b", "/c"].join(d));
  expect(mergePath([["C:\\X", "c:\\x"].join(d)], true)).toBe("C:\\X");
  expect(mergePath([["/A", "/a"].join(d)], false)).toBe(["/A", "/a"].join(d));
  expect(macPathExtras("/Users/ann").split(d).map((p) => p.replace(/\\/g, "/"))).toEqual(["/Users/ann/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]);
});
