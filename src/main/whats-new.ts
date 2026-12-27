import { readConfig, writeConfig } from "../core/config.js";
import { setupState } from "../core/setup.js";

/**
 * What changed since the version the person last used, for the pop-up after an update. The notes
 * are the GitHub releases' own. config.json's `whatsNewSeen` is the last version whose changes
 * were seen; it moves on only when the pop-up is closed or there is nothing to show, so a start
 * without a window or without a connection doesn't lose them.
 */
export interface ReleaseNotes {
  version: string;
  date: string;
  changes: string[];
}

export interface WhatsNew {
  version: string;
  /** The version last seen; null when it isn't known (an update from before this was recorded). */
  since: string | null;
  releases: ReleaseNotes[];
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const RELEASES = "https://api.github.com/repos/ianlee74/JobTracker/releases";
const PER_PAGE = 100;
const MAX_PAGES = 10;

function parts(version: unknown): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ""));
  return m ? m.slice(1).map(Number) : null;
}

/** Negative when a is older than b. Both must be x.y.z. */
export function compareVersions(a: string, b: string): number {
  const x = parts(a)!, y = parts(b)!;
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
}

/**
 * The changes in a release's generated notes ("* <PR title> by @someone in <url>"), without the
 * title prefixes that only matter to development. PRs that don't change the app (the prefixes
 * scripts/release-plan.mjs makes no release for) are left out.
 */
export function parseChanges(body: unknown): string[] {
  const out: string[] = [];
  let skip = false;
  for (const line of String(body ?? "").split(/\r?\n/)) {
    // GitHub adds a "New Contributors" list below the changes.
    if (/^#+\s/.test(line)) skip = /new contributors/i.test(line);
    if (skip) continue;
    const item = /^[*-]\s+(.+)$/.exec(line);
    if (!item) continue;
    const title = item[1]!.replace(/\s+by @\S+ in https?:\/\/\S+\s*$/, "").replace(/^#\d+:\s*/, "").trim();
    if (/^(docs|chore|tests?|ci|build|release)(\([^)]+\))?!?:\s/i.test(title)) continue;
    const text = title.replace(/^(feat|feature|fix)(\([^)]+\))?!?:\s*/i, "");
    if (text) out.push(text[0]!.toUpperCase() + text.slice(1));
  }
  return out;
}

/** The releases after `since` up to `current` that changed the app, newest first. Without `since`, just `current`. */
export function releasesSince(releases: any[], since: string | null, current: string): ReleaseNotes[] {
  return releases
    .filter((r) => !r?.draft && parts(r?.tag_name))
    .map((r) => ({ version: String(r.tag_name).replace(/^v/, ""), date: String(r.published_at ?? ""), changes: parseChanges(r.body) }))
    .filter((r) => r.changes.length && compareVersions(r.version, current) <= 0 && compareVersions(r.version, since ?? current) >= (since ? 1 : 0))
    .sort((a, b) => compareVersions(b.version, a.version));
}

async function fetchReleases(downTo: string, fetchFn: Fetch): Promise<any[]> {
  const all: any[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await fetchFn(`${RELEASES}?per_page=${PER_PAGE}&page=${page}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "JobTracker" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const list = (await res.json()) as any[];
    all.push(...list);
    if (list.length < PER_PAGE || list.some((r) => parts(r.tag_name) && compareVersions(r.tag_name, downTo) <= 0)) break;
  }
  return all;
}

export function markSeen(current: string) {
  writeConfig({ whatsNewSeen: current });
}

/** What to show in the pop-up, or null for nothing. Throws when the notes can't be fetched, so the caller can try again. */
export async function whatsNew(current: string, fetchFn: Fetch): Promise<WhatsNew | null> {
  if (!parts(current)) return null;
  const saved = readConfig().whatsNewSeen;
  const since = parts(saved) ? String(saved) : null;
  if (since) {
    // An older build run beside a newer one keeps the newer mark.
    if (compareVersions(current, since) <= 0) return null;
  } else {
    // Automated runs (e2e) see it only when they set a version.
    if (process.env.JOBTRACKER_NO_FIRST_RUN) return null;
    // A new install has no earlier version.
    if (setupState().status === "pending") {
      markSeen(current);
      return null;
    }
  }
  const releases = releasesSince(await fetchReleases(since ?? current, fetchFn), since, current);
  if (!releases.length) {
    markSeen(current);
    return null;
  }
  return { version: current, since, releases };
}
