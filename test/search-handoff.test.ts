import { expect, test } from "vitest";
import { handoffData, handoffPersonId, searchArg } from "../src/main/search-handoff.js";

const EXE = "C:\\Users\\ann\\AppData\\Local\\Programs\\JobTracker\\JobTracker.exe";
// What the open app's second-instance handler got for `JobTracker.exe --run-search 1`
// (recorded with Electron 45): Chromium put switches first, added its own, ids last.
const REORDERED = [EXE, "--run-search", "--allow-file-access-from-files", "1"];

test("reads the person id from a start's own argv", () => {
  expect(searchArg([EXE, "--run-search", "3"])).toBe(3);
  expect(searchArg([EXE, "--run-search=12"])).toBe(12);
  expect(searchArg([EXE])).toBeNull();
  expect(searchArg([EXE, "--run-search"])).toBeNull();
  expect(searchArg([EXE, "--run-search", "0"])).toBeNull();
  expect(searchArg([EXE, "--run-search", "2x"])).toBeNull();
});

test("never takes a Chromium switch for the id in a reordered argv", () => {
  expect(searchArg(REORDERED)).toBeNull();
});

test("a second start sends the id as additionalData, and the open app reads it", () => {
  const data = handoffData([EXE, "--run-search", "1"]);
  expect(data).toEqual({ runSearch: 1 });
  // Round-trips as Electron passes it: structured-cloned, next to the reordered argv.
  expect(handoffPersonId(structuredClone(data), REORDERED)).toBe(1);
});

test("a plain second start (bring the window forward) asks for no search", () => {
  expect(handoffData([EXE])).toEqual({});
  expect(handoffPersonId({}, [EXE, "--allow-file-access-from-files"])).toBeNull();
  expect(handoffPersonId(undefined, [EXE])).toBeNull();
  expect(handoffPersonId({ runSearch: "nope" }, [EXE])).toBeNull();
});

test("falls back to an argv id joined with = when no additionalData came", () => {
  expect(handoffPersonId(undefined, [EXE, "--allow-file-access-from-files", "--run-search=4"])).toBe(4);
});
