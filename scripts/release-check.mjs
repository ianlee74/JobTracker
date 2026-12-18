// Publish-time checks for .github/workflows/publish.yml (as MarKus does, Windows only).
// No argument: is the finished "Release now" run still the head of main, and which version did
// its installer build? Prints `version=` (empty: nothing to publish) to GITHUB_OUTPUT.
// `assets`: are the downloaded installer files complete, and does latest.yml point at them?
import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const ARTIFACT_PREFIX = "JobTracker-installer-";

// A completed run can be obsolete by the time it gets the publication lock.
export function candidateVersion(source, head, artifacts) {
  if (source !== head || !artifacts.length) return "";
  const builds = artifacts.filter((a) => !a.expired && a.name.startsWith(ARTIFACT_PREFIX));
  if (builds.length !== 1) throw Error("Expected one installer build");
  const version = builds[0].name.slice(ARTIFACT_PREFIX.length);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Unexpected release version " + version);
  return version;
}

export function verifyAssets(version, files, manifest) {
  for (const f of [`JobTracker-Setup-${version}.exe`, `JobTracker-Setup-${version}.exe.blockmap`, "latest.yml"]) {
    if (!files.includes(f)) throw Error("Missing " + f);
  }
  const lines = manifest.split(/\r?\n/);
  if (!lines.includes("version: " + version)) throw Error("Incorrect updater version");
  const urls = lines.filter((l) => l.trim().startsWith("- url: ")).map((l) => l.trim().slice(7));
  if (!urls.length || urls.some((u) => !files.includes(u))) throw Error("Updater references missing download");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_REPOSITORY, RUN_ID, SOURCE_SHA, GITHUB_OUTPUT, VERSION } = process.env;
  if (process.argv[2] === "assets") {
    verifyAssets(VERSION, readdirSync("packages"), readFileSync("packages/latest.yml", "utf8"));
  } else {
    const api = (route) =>
      JSON.parse(execFileSync("gh", ["api", "repos/" + GITHUB_REPOSITORY + "/" + route], { encoding: "utf8" }));
    const version = candidateVersion(
      SOURCE_SHA,
      api("commits/main").sha,
      api("actions/runs/" + RUN_ID + "/artifacts").artifacts,
    );
    console.log(version ? "Releasing " + version : "No release needed or candidate superseded");
    appendFileSync(GITHUB_OUTPUT, "version=" + version + "\n");
  }
}
