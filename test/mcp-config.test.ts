import { expect, test } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { previewDesktopConfig, writeDesktopConfig } from "../src/core/mcp-config.js";

const want = { command: "C:\\Apps\\JobTracker.exe", args: ["--mcp"] };
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "jt-cfg-")), "Claude", "claude_desktop_config.json");

test("creates the config when there is none", () => {
  const file = tmp();
  writeDesktopConfig(file, want);
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ mcpServers: { jobtracker: want } });
  expect(fs.existsSync(`${file}.bak`)).toBe(false);
});

test("keeps other servers and settings, replaces the old entry, saves a .bak", () => {
  const file = tmp();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const old = { theme: "dark", mcpServers: { other: { command: "x" }, jobtracker: { command: "node", args: ["server/mcp-server.js"] } } };
  fs.writeFileSync(file, JSON.stringify(old));
  expect(previewDesktopConfig(file, want).before).toEqual(old.mcpServers.jobtracker);
  writeDesktopConfig(file, want);
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ theme: "dark", mcpServers: { other: { command: "x" }, jobtracker: want } });
  expect(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8"))).toEqual(old);
});

test("refuses to touch a config that isn't valid JSON", () => {
  const file = tmp();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{ broken");
  expect(() => writeDesktopConfig(file, want)).toThrow(/isn't valid JSON/);
  expect(fs.readFileSync(file, "utf8")).toBe("{ broken");
  expect(fs.existsSync(`${file}.bak`)).toBe(false);
});
