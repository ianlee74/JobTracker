// Works out the next release version from what merged into main since the latest published
// release (as MarKus does). Used by .github/workflows/release-now.yml; prints `version=` (empty
// for no release) to GITHUB_OUTPUT.
//
// Each merged PR counts once. A `release:none|patch|minor|major` label on the PR decides its bump;
// otherwise its title does: `feat: …` / `Feature: …` is minor, `type!: …` or a BREAKING CHANGE
// line is major, `Docs:`, `Chore:`, `Test:`, `CI:`, `Build:`, `Release:` need no release, and
// anything else (JobTracker's usual `Area: summary`) is a patch. The highest bump wins.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const levels = ["none", "patch", "minor", "major"];

export function level({ title, body = "", labels = [] }) {
  const overrides = levels.filter((l) => labels.includes("release:" + l));
  if (overrides.length > 1) throw Error("Conflicting release labels on " + title);
  if (overrides.length) return overrides[0];
  const match = /^([a-z]+)(?:\([^)]+\))?(!)?:\s/i.exec(title);
  if (match?.[2] || /^BREAKING[ -]CHANGE:/m.test(body)) return "major";
  switch (match?.[1].toLowerCase()) {
    case "feat":
    case "feature":
      return "minor";
    case "docs":
    case "chore":
    case "test":
    case "ci":
    case "build":
    case "release":
      return "none";
    default:
      return "patch";
  }
}

export function nextVersion(tag, changes) {
  const parts = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  if (!parts) throw Error("Expected a published vX.Y.Z release");
  const [major, minor, patch] = parts.slice(1).map(Number);
  const bump = changes.reduce((highest, change) => Math.max(highest, levels.indexOf(level(change))), 0);
  return ["", [major, minor, patch + 1].join("."), [major, minor + 1, 0].join("."), [major + 1, 0, 0].join(".")][bump];
}

export function collectChanges(commits, pullsFor) {
  const changes = new Map();
  for (const commit of commits) {
    const pr = pullsFor(commit).find((p) => p.merged_at && p.base.ref === "main");
    if (pr) {
      changes.set(pr.number, { title: pr.title, body: pr.body ?? "", labels: pr.labels.map((l) => l.name) });
    } else {
      const [title, ...body] = commit.message.split("\n");
      changes.set(commit.sha, { title, body: body.join("\n") });
    }
  }
  return [...changes.values()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const run = (bin, ...args) => execFileSync(bin, args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
  const api = (route) => JSON.parse(run("gh", "api", "repos/" + process.env.GITHUB_REPOSITORY + "/" + route));
  const tag = api("releases/latest").tag_name;
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error("Unexpected release tag");
  run("git", "merge-base", "--is-ancestor", tag, "HEAD");
  const history = run("git", "rev-list", "--first-parent", tag + "..HEAD");
  const commits = history
    ? history.split("\n").map((sha) => ({ sha, message: run("git", "show", "-s", "--format=%B", sha) }))
    : [];
  const changes = collectChanges(commits, (c) => api("commits/" + c.sha + "/pulls"));
  const version = nextVersion(tag, changes);
  console.log("Published:", tag, "Changes:", changes.length, "Next:", version || "no release");
  for (const c of changes) console.log("  " + level(c).padEnd(5), c.title);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "version=" + version + "\n");
}
