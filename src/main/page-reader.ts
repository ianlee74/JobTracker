import { app, BrowserWindow, session, type Session, type WebContents, type WebFrameMain } from "electron";
import { isPrivateAddress, mayClick, type PageRequest, type PageResult } from "../core/page-reader.js";

/**
 * Opens a page in a hidden window, lets its scripts fill it in, and returns what it shows
 * (core/page-reader.ts). The addresses come from an AI model that reads the web, so the window
 * is cut off from the app and this computer: its own in-memory session, sandboxed, web addresses
 * only, nothing on the local network, no pop-ups, downloads or permissions.
 *
 * It is a plain visitor. A site that refuses it is reported, never worked around.
 */
const LOAD_MS = 25_000;
const STABLE_MS = 1_500;
const HOST_GAP_MS = 2_000;
const MAX_WINDOWS = 2;
const REFUSED = [401, 403, 429];
/** A page with less text than this is probably still a shell, so it gets longer to fill in. */
const SHELL_CHARS = 400;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** What the network saw for each open window. */
interface Traffic {
  pending: Set<number>;
  refused: Map<string, number>;
}
const traffic = new Map<number, Traffic>();

/** "careers.example.com" and "api.example.com" are one site; a tracker elsewhere isn't. */
const siteOf = (host: string) => host.split(".").slice(-2).join(".");

const lookups = new Map<string, Promise<boolean>>();
/** Whether a name leads to this computer or its network. One that can't be looked up fails by itself. */
function isPrivateHost(ses: Session, host: string): Promise<boolean> {
  if (isPrivateAddress(host)) return Promise.resolve(true);
  let known = lookups.get(host);
  if (!known) {
    known = ses.resolveHost(host).then((r) => r.endpoints.some((e) => isPrivateAddress(e.address)), () => false);
    lookups.set(host, known);
    setTimeout(() => lookups.delete(host), 60_000).unref();
  }
  return known;
}

async function mayRequest(ses: Session, raw: string): Promise<boolean> {
  const u = new URL(raw);
  if (u.protocol === "data:" || u.protocol === "blob:") return true;
  if (!/^(https?|wss?):$/.test(u.protocol)) return false;
  // Tests serve their pages from this computer.
  if (process.env.JOBTRACKER_TEST_PAGE_HOST && u.host === process.env.JOBTRACKER_TEST_PAGE_HOST) return true;
  return !(await isPrivateHost(ses, u.hostname));
}

let ready: Session | null = null;
function pageSession(): Session {
  if (ready) return ready;
  const ses = session.fromPartition("page-reader");
  ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
  ses.setPermissionCheckHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((d, done) => {
    const counts = d.resourceType === "xhr" || d.resourceType === "script" || d.resourceType === "mainFrame" || d.resourceType === "subFrame";
    mayRequest(ses, d.url).then(
      (ok) => {
        if (ok && counts) traffic.get(d.webContentsId ?? -1)?.pending.add(d.id);
        done({ cancel: !ok });
      },
      () => done({ cancel: true }),
    );
  });
  ses.webRequest.onCompleted((d) => {
    const t = traffic.get(d.webContentsId ?? -1);
    t?.pending.delete(d.id);
    if (d.resourceType === "xhr" && REFUSED.includes(d.statusCode)) t?.refused.set(new URL(d.url).hostname, d.statusCode);
  });
  ses.webRequest.onErrorOccurred((d) => void traffic.get(d.webContentsId ?? -1)?.pending.delete(d.id));
  return (ready = ses);
}

// ---- Run inside the page ----

/** Shared helpers for the scripts below: what is visible, and what a control is called. */
const HELPERS = `
  const seen = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const squash = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const nameOf = (e) => squash(e.getAttribute('aria-label') || e.innerText || e.value || e.title);
  const roots = (root, out = [root]) => { for (const e of root.querySelectorAll('*')) if (e.shadowRoot) roots(e.shadowRoot, (out.push(e.shadowRoot), out)); return out; };
  const all = (sel) => roots(document).flatMap((r) => [...r.querySelectorAll(sel)]);
  // innerText of something not shown is its source, so scripts and styles in a shadow root are left out.
  const inner = () => roots(document).slice(1).flatMap((r) => [...r.children]).filter((e) => !/^(script|style|template|link)$/i.test(e.tagName) && seen(e));
  const CONTROLS = 'button, summary, input[type=button], input[type=submit], [role=button], [role=tab], [role=option], [role=checkbox], [role=radio], [role=menuitem], [role=menuitemcheckbox], label';
`;

const LENGTH = `(() => { ${HELPERS} return document.body ? document.body.innerText.length + inner().reduce((n, e) => n + (e.innerText || '').length, 0) : 0; })()`;

/** The visible text, with each link's address after it, so a job's title and URL stay together. */
const EXTRACT = `(() => { ${HELPERS}
  const here = location.href.split('#')[0];
  const controls = [...new Set(all(CONTROLS).filter(seen).map(nameOf).filter((n) => n && n.length <= 80))];
  for (const a of all('a[href], [role=link][href], button[href]')) {
    if (!seen(a) || !squash(a.innerText) || a.closest('header, footer, nav')) continue;
    let u; try { u = new URL(a.getAttribute('href'), document.baseURI); } catch { continue; }
    if (!/^https?:$/.test(u.protocol) || u.href.split('#')[0] === here || u.href.length > 300) continue; // longer ones are share and tracking links
    a.append(' (' + u.href + ')');
  }
  const text = [document.body, ...inner()].map((e) => (e && e.innerText) || '').filter(Boolean).join('\\n');
  // An unbroken run this long is encoded data, not words or an address.
  return { text: text.replace(/\\S{400,}/g, '').replace(/[ \\t]+/g, ' ').replace(/\\s*\\n\\s*/g, '\\n').trim(), controls };
})()`;

/** Focuses the page's job search box and empties it. */
const FOCUS_SEARCH = `(() => { ${HELPERS}
  const score = (e) => {
    const s = [e.type, e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ').toLowerCase();
    if (/location|city|zip|postal|country|e-?mail|phone|password/.test([e.name, e.id, e.placeholder, e.getAttribute('aria-label')].join(' ').toLowerCase())) return 0;
    return (/keyword|job title/.test(s) ? 4 : 0) + (/search|query/.test(s) ? 2 : 0) + (/job/.test(s) ? 1 : 0) + (e.closest('main, [role=main]') && /search|query|keyword|job/.test(s) ? 2 : 0);
  };
  const best = all('input:not([type]), input[type=text], input[type=search]').filter((e) => seen(e) && !e.disabled && !e.readOnly).map((e) => [score(e), e]).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0])[0];
  if (!best) return false;
  best[1].focus(); best[1].select();
  return true;
})()`;

/** Clicks the control or link with this label: an exact match first, then one that starts with it. */
const clickScript = (label: string) => `(() => { ${HELPERS}
  const want = ${JSON.stringify(label)}.replace(/\\s+/g, ' ').trim().toLowerCase();
  const found = all(CONTROLS + ', a[href]').filter((e) => seen(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true').map((e) => [nameOf(e), e]);
  const hit = found.find(([n]) => n.toLowerCase() === want) || found.find(([n]) => n.toLowerCase().startsWith(want));
  if (!hit) return null;
  return { name: hit[0] };
})()`;
const doClick = (name: string) => `(() => { ${HELPERS}
  const hit = all(CONTROLS + ', a[href]').find((e) => seen(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && nameOf(e) === ${JSON.stringify(name)});
  if (hit) { hit.removeAttribute('target'); hit.click(); }
  return !!hit;
})()`;

// ---- Driving the window ----

/** The page and the frames in it: many companies show another site's job board in a frame. */
const framesOf = (wc: WebContents): WebFrameMain[] => wc.mainFrame.framesInSubtree.filter((f) => f === wc.mainFrame || /^https?:/.test(f.url));

/** A script's result in one frame; a frame that is busy navigating gives nothing. */
const inFrame = (f: WebFrameMain, code: string): Promise<any> => Promise.race([f.executeJavaScript(code, true).catch(() => undefined), sleep(5_000)]);

async function textLength(wc: WebContents): Promise<number> {
  const lengths = await Promise.all(framesOf(wc).map((f) => inFrame(f, LENGTH)));
  return lengths.reduce((n: number, l) => n + (Number(l) || 0), 0);
}

/** Waits until the page has stopped filling in. False when it was still changing at the end. */
async function settle(wc: WebContents, until: number): Promise<boolean> {
  let last = -1;
  let since = Date.now();
  while (Date.now() < until) {
    await sleep(300);
    const n = await textLength(wc);
    if (n !== last) {
      last = n;
      since = Date.now();
      continue;
    }
    const quiet = Date.now() - since;
    const idle = !wc.isLoadingMainFrame() && !traffic.get(wc.id)?.pending.size;
    // Some pages never stop making requests, so unchanged text settles it after a while too.
    if (quiet >= STABLE_MS && n >= SHELL_CHARS && idle) return true;
    if (quiet >= STABLE_MS * 3 && (idle || n >= SHELL_CHARS)) return true;
  }
  return false;
}

async function open(req: PageRequest): Promise<PageResult> {
  const ses = pageSession();
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 1600,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const wc = win.webContents;
  const id = wc.id;
  const seen: Traffic = { pending: new Set(), refused: new Map() };
  traffic.set(id, seen);
  const notes: string[] = [];
  let status = 0;
  let failed = "";
  try {
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-prevent-unload", (e) => e.preventDefault());
    wc.on("did-navigate", (_e, _url, code) => void (status = code));
    wc.on("did-fail-load", (_e, code, why, _url, main) => {
      if (main && code !== -3) failed = why || `error ${code}`; // -3: replaced by another navigation
    });
    const end = Date.now() + LOAD_MS;
    // Resolves only when everything has loaded, which some pages never do: settle() decides.
    void wc.loadURL(req.url).catch(() => {});
    let settled = await settle(wc, end);
    if (failed && !status) throw new Error(`The page couldn't be opened: ${failed}`);

    if (req.search?.trim()) {
      if (await inFrame(wc.mainFrame, FOCUS_SEARCH)) {
        await wc.insertText(req.search.trim());
        await sleep(300);
        for (const type of ["keyDown", "char", "keyUp"] as const) wc.sendInputEvent({ type, keyCode: type === "char" ? "\r" : "Enter" });
        await sleep(700);
        settled = await settle(wc, Date.now() + LOAD_MS);
      } else notes.push("No search box was found, so nothing was searched for.");
    }

    for (const label of req.click ?? []) {
      if (!mayClick(label)) {
        notes.push(`"${label}" was not clicked: this tool only reads, and never applies, signs in, sends or saves.`);
        break;
      }
      let done = false;
      for (const f of framesOf(wc)) {
        const hit = await inFrame(f, clickScript(label));
        if (!hit) continue;
        // The control's own name can say more than the label that found it.
        if (mayClick(hit.name)) done = !!(await inFrame(f, doClick(hit.name)));
        break;
      }
      if (!done) {
        notes.push(`Nothing that may be clicked is labelled "${label}", so the clicks stopped there.`);
        break;
      }
      await sleep(700);
      settled = await settle(wc, Date.now() + LOAD_MS);
    }

    const parts = (await Promise.all(framesOf(wc).map((f) => inFrame(f, EXTRACT)))).filter((p) => p?.text);
    if (!settled) notes.push("The page was still changing when it was read, so parts may be missing.");
    const host = siteOf(new URL(wc.getURL() || req.url).hostname);
    const refused = [...seen.refused].find(([h]) => siteOf(h) === host);
    if (REFUSED.includes(status)) notes.push(`The site refused this page (HTTP ${status}). Don't try it again in this run.`);
    else if (refused) notes.push(`The site refused some of the page's own requests (HTTP ${refused[1]}), so listings may be missing.${refused[1] === 429 ? " It is limiting how often it may be asked: leave it for a few minutes." : ""}`);
    return {
      url: wc.getURL() || req.url,
      title: wc.getTitle(),
      status,
      text: parts.map((p) => p.text).join("\n\n"),
      controls: [...new Set(parts.flatMap((p) => p.controls as string[]))].filter(mayClick).slice(0, 80),
      notes,
    };
  } finally {
    traffic.delete(id);
    if (!win.isDestroyed()) win.destroy();
  }
}

// One page of a site at a time with a pause between, and few windows at once.
const hosts = new Map<string, Promise<unknown>>();
let openWindows = 0;
const waiting: (() => void)[] = [];

async function withWindow<T>(fn: () => Promise<T>): Promise<T> {
  if (openWindows >= MAX_WINDOWS) await new Promise<void>((r) => waiting.push(r));
  else openWindows++;
  try {
    return await fn();
  } finally {
    // Hand the place to the next in line, or give it up.
    const next = waiting.shift();
    if (next) next();
    else openWindows--;
  }
}

export async function readPage(req: PageRequest): Promise<PageResult> {
  await app.whenReady();
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    throw new Error("That is not a web address.");
  }
  if (!/^https?:$/.test(url.protocol) || !(await mayRequest(pageSession(), url.href))) throw new Error("Only public http and https pages can be read.");
  const before = hosts.get(url.host);
  const mine = (before ?? Promise.resolve()).then(() => withWindow(() => open({ ...req, url: url.href })));
  const slot = mine.catch(() => {}).then(() => sleep(HOST_GAP_MS));
  hosts.set(url.host, slot);
  void slot.then(() => {
    if (hosts.get(url.host) === slot) hosts.delete(url.host);
  });
  return mine;
}
