import assert from "node:assert/strict";
import { test } from "vitest";
import { level, nextVersion, collectChanges } from "../scripts/release-plan.mjs";
import { candidateVersion, verifyAssets } from "../scripts/release-check.mjs";

test("release level from PR title and labels", () => {
  assert.equal(level({ title: "Theme: add Light and Match system alongside Dark" }), "patch");
  assert.equal(level({ title: "feat: automatic releases" }), "minor");
  assert.equal(level({ title: "feat(ui)!: new layout" }), "major");
  assert.equal(level({ title: "Fix: x", body: "BREAKING CHANGE: db format" }), "major");
  for (const t of ["Docs: readme", "Chore: deps", "CI: cache", "Release: automatic", "chore(release): v2.1.1"]) {
    assert.equal(level({ title: t }), "none", t);
  }
  assert.equal(level({ title: "Docs: readme", labels: ["release:minor"] }), "minor");
  assert.equal(level({ title: "Theme: x", labels: ["release:none"] }), "none");
  assert.throws(() => level({ title: "x", labels: ["release:none", "release:patch"] }));
});

test("next version takes the highest bump", () => {
  assert.equal(nextVersion("v2.1.0", []), "");
  assert.equal(nextVersion("v2.1.0", [{ title: "Docs: x" }]), "");
  assert.equal(nextVersion("v2.1.0", [{ title: "Docs: x" }, { title: "Theme: y" }]), "2.1.1");
  assert.equal(nextVersion("v2.1.0", [{ title: "Theme: y" }, { title: "feat: z" }]), "2.2.0");
  assert.equal(nextVersion("v2.1.3", [{ title: "x", labels: ["release:major"] }]), "3.0.0");
  assert.throws(() => nextVersion("2.1.0", []));
});

test("a PR counts once however many commits it has", () => {
  const pr = { number: 7, merged_at: "t", base: { ref: "main" }, title: "Theme: y", body: null, labels: [{ name: "release:minor" }] };
  const changes = collectChanges(
    [{ sha: "a", message: "m1" }, { sha: "b", message: "m2" }, { sha: "c", message: "Docs: direct\n\nbody" }],
    (c: { sha: string }) => (c.sha === "c" ? [] : [pr]),
  );
  assert.deepEqual(changes, [
    { title: "Theme: y", body: "", labels: ["release:minor"] },
    { title: "Docs: direct", body: "\nbody" },
  ]);
});

test("candidate version comes from the single installer artifact of the head of main", () => {
  const art = [{ name: "JobTracker-installer-2.1.1", expired: false }];
  assert.equal(candidateVersion("s", "s", art), "2.1.1");
  assert.equal(candidateVersion("s", "newer", art), "");
  assert.equal(candidateVersion("s", "s", []), "");
  assert.throws(() => candidateVersion("s", "s", [...art, { name: "JobTracker-installer-2.1.2", expired: false }]));
});

test("installer assets must match latest.yml", () => {
  const files = ["JobTracker-Setup-2.1.1.exe", "JobTracker-Setup-2.1.1.exe.blockmap", "latest.yml"];
  const manifest = "version: 2.1.1\nfiles:\n  - url: JobTracker-Setup-2.1.1.exe\n    sha512: x\npath: JobTracker-Setup-2.1.1.exe\n";
  verifyAssets("2.1.1", files, manifest);
  assert.throws(() => verifyAssets("2.1.1", ["JobTracker-Setup-2.1.1.exe", "latest.yml"], manifest));
  assert.throws(() => verifyAssets("2.1.1", files, manifest.replace("version: 2.1.1", "version: 2.1.0")));
  assert.throws(() => verifyAssets("2.1.1", files, manifest.replace("- url: JobTracker-Setup-2.1.1.exe", "- url: other.exe")));
});
