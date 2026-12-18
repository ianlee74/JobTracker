/**
 * Which URLs a window may navigate to or open as an app window. Pure (no Electron import) so the
 * unit tests can load it.
 *
 * Node's URL gives a custom scheme such as jobtracker:// the origin "null", so origins are
 * compared as protocol + host rather than with URL.origin. An empty pathname counts as "/".
 */

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function originKey(u: URL): string {
  return `${u.protocol}//${u.host}`.toLowerCase();
}

/** The URL, when it belongs to one of the app's origins (e.g. "jobtracker://app"). */
function appUrl(url: string, appOrigins: readonly string[]): URL | null {
  const u = parse(url);
  if (!u) return null;
  const key = originKey(u);
  for (const o of appOrigins) {
    const ou = parse(o);
    if (ou && originKey(ou) === key) return u;
  }
  return null;
}

const pathOf = (u: URL) => u.pathname || "/";

/**
 * The app pages that may open in a window of their own: a job's edit page (/?editJob= or
 * /index.html?editJob=) and the email digest preview.
 */
export function isAppWindowUrl(url: string, appOrigins: readonly string[]): boolean {
  const u = appUrl(url, appOrigins);
  if (!u) return false;
  const p = pathOf(u);
  if ((p === "/" || p === "/index.html") && u.searchParams.has("editJob")) return true;
  return p === "/api/interested-email/preview";
}

/** Whether a window may navigate in place: only to the app's document, with any query. */
export function isAllowedMainNavigation(url: string, appOrigins: readonly string[]): boolean {
  const u = appUrl(url, appOrigins);
  if (!u) return false;
  const p = pathOf(u);
  return p === "/" || p === "/index.html";
}

/**
 * Whether a window opened at homeUrl may navigate in place to url: the app's document (as
 * isAllowedMainNavigation), or the window's own home page when that is an app-window page.
 *
 * A child window opened with window.open (the email digest preview) loads its page through a
 * renderer-initiated navigation, which fires will-navigate. Without the second clause the guard
 * cancels the preview's own load and the window stays blank. The clause is limited to the
 * window's own home URL (same origin, path and query; the hash is ignored), and only when that
 * URL is already on the app-window allow-list, so no window gains a destination it couldn't
 * already be opened at.
 */
export function isAllowedNavigation(url: string, homeUrl: string, appOrigins: readonly string[]): boolean {
  if (isAllowedMainNavigation(url, appOrigins)) return true;
  if (!isAppWindowUrl(homeUrl, appOrigins)) return false;
  const u = appUrl(url, appOrigins);
  const h = appUrl(homeUrl, appOrigins);
  if (!u || !h) return false;
  return originKey(u) === originKey(h) && pathOf(u) === pathOf(h) && u.search === h.search;
}
