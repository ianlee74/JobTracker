import type { Report } from "../shared/report.js";

/**
 * Bug reports and feature requests, filed as GitHub issues without leaving the app. GitHub takes
 * issues only from an account, and the app can't carry a token of its own, so the person signs in to
 * GitHub once (the device flow: they enter a short code in the browser) and the issue is theirs.
 * The client id names JobTracker's GitHub App, which may only write issues in this repository. It
 * is public, not a secret. Without one, the app opens GitHub's own form, filled in.
 */
export const GITHUB_CLIENT_ID = "Iv23liIP2dFqP3G9rwZw";

const REPO = "ianlee74/JobTracker";
const LABELS = { bug: "bug", feature: "enhancement" };
const MAX_URL = 7000;

export interface Sent {
  number: number;
  url: string;
}
export interface DeviceCode {
  code: string;
  url: string;
}
interface Token {
  access: string;
  refresh?: string;
}

export interface FeedbackDeps {
  clientId: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** The saved sign-in; "" forgets it. */
  load: () => Promise<string | undefined>;
  save: (value: string) => Promise<void>;
  /** "JobTracker 2.9.1 on Windows 10.0.26100 (x64)", added below each report. */
  about: string;
  sleep?: (ms: number) => Promise<void>;
}

export function issueFields(report: Report, about: string) {
  const title = String(report?.title ?? "").trim();
  const details = String(report?.details ?? "").trim();
  if (!title || !details) throw new Error("Give the report a title and a description.");
  const type = report.type === "feature" ? "feature" : "bug";
  // GitHub drops labels from people who don't work on the repository, so the text says it too.
  return { title, body: `**${type === "bug" ? "Bug report" : "Feature request"}**\n\n${details}\n\n---\n${about}`, labels: [LABELS[type]] };
}

/** GitHub's own new-issue page, filled in. A very long description is cut, since the address can't hold it. */
export function issuePage(report: Report, about: string): string {
  const { title, body, labels } = issueFields(report, about);
  const page = (text: string) => `https://github.com/${REPO}/issues/new?${new URLSearchParams({ title: title.slice(0, 250), labels: labels.join(","), body: text })}`;
  let text = body;
  while (page(text).length > MAX_URL) text = `${text.slice(0, Math.floor(text.length * 0.9))}…`;
  return page(text);
}

export class Feedback {
  private flow: { device: string; interval: number; until: number; stop: AbortController } | null = null;

  constructor(private deps: FeedbackDeps) {}

  /** Files the report; without a sign-in that works, starts one and returns the code to enter. */
  async send(report: Report): Promise<{ sent: Sent } | { signIn: DeviceCode }> {
    const issue = issueFields(report, this.deps.about);
    const token = await this.token();
    if (!token) return { signIn: await this.startSignIn() };
    let res = await this.post(token.access, issue);
    if (res.status === 401) {
      const fresh = await this.refresh(token);
      if (!fresh) {
        await this.deps.save("");
        return { signIn: await this.startSignIn() };
      }
      res = await this.post(fresh.access, issue);
    }
    if (res.status !== 201) {
      const why = ((await res.json().catch(() => null)) as any)?.message;
      throw new Error(`GitHub didn't take the report (${res.status}${why ? `: ${why}` : ""}).`);
    }
    const made = (await res.json()) as any;
    return { sent: { number: made.number, url: made.html_url } };
  }

  /** Resolves once the person has entered the code. */
  async signedIn(): Promise<void> {
    const flow = this.flow;
    if (!flow) throw new Error("The sign-in to GitHub was cancelled.");
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    try {
      while (Date.now() < flow.until) {
        await sleep(flow.interval * 1000);
        if (flow.stop.signal.aborted) throw new Error("The sign-in to GitHub was cancelled.");
        // A lost connection is no answer: ask again.
        const r = await this.oauth("oauth/access_token", { device_code: flow.device, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }).catch(() => ({ error: "authorization_pending" }) as any);
        if (flow.stop.signal.aborted) throw new Error("The sign-in to GitHub was cancelled.");
        if (r.access_token) return void (await this.keep(r));
        if (r.error === "slow_down") flow.interval = Number(r.interval) || flow.interval + 5;
        else if (r.error === "access_denied") throw new Error("GitHub wasn't allowed to sign you in.");
        else if (r.error === "expired_token") break;
        else if (r.error !== "authorization_pending") throw new Error(`GitHub couldn't sign you in: ${r.error_description ?? r.error ?? "no reason given"}`);
      }
      throw new Error("The code has expired. Send the report again for a new one.");
    } finally {
      if (this.flow === flow) this.flow = null;
    }
  }

  cancel() {
    this.flow?.stop.abort();
    this.flow = null;
  }

  private async startSignIn(): Promise<DeviceCode> {
    this.cancel();
    const r = await this.oauth("device/code", {});
    if (!r.device_code) throw new Error(`GitHub couldn't start the sign-in: ${r.error_description ?? r.error ?? "no reason given"}`);
    this.flow = { device: r.device_code, interval: Number(r.interval) || 5, until: Date.now() + (Number(r.expires_in) || 900) * 1000, stop: new AbortController() };
    return { code: r.user_code, url: r.verification_uri };
  }

  private async token(): Promise<Token | null> {
    try {
      const t = JSON.parse((await this.deps.load()) ?? "");
      return t?.access ? t : null;
    } catch {
      return null;
    }
  }

  private async keep(r: any): Promise<Token> {
    const token: Token = { access: r.access_token, ...(r.refresh_token ? { refresh: r.refresh_token } : {}) };
    await this.deps.save(JSON.stringify(token));
    return token;
  }

  private async refresh(token: Token): Promise<Token | null> {
    if (!token.refresh) return null;
    const r = await this.oauth("oauth/access_token", { grant_type: "refresh_token", refresh_token: token.refresh });
    return r.access_token ? this.keep(r) : null;
  }

  private async oauth(page: string, fields: Record<string, string>): Promise<any> {
    const res = await this.deps.fetch(`https://github.com/login/${page}`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "JobTracker" },
      body: JSON.stringify({ client_id: this.deps.clientId, ...fields }),
      signal: AbortSignal.timeout(15_000),
    });
    return res.json().catch(() => ({ error: `it answered ${res.status}` }));
  }

  private post(token: string, issue: object): Promise<Response> {
    return this.deps.fetch(`https://api.github.com/repos/${REPO}/issues`, {
      method: "POST",
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json", "User-Agent": "JobTracker" },
      body: JSON.stringify(issue),
      signal: AbortSignal.timeout(20_000),
    });
  }
}

let shared: Feedback | null = null;

/** The report form's calls (renderer/ReportForm.tsx). */
export async function feedbackCall(args: any): Promise<unknown> {
  const { app, net, shell } = await import("electron");
  const system = { win32: "Windows", darwin: "macOS" }[process.platform as string] ?? process.platform;
  const about = `JobTracker ${app.getVersion()} on ${system} ${process.getSystemVersion()} (${process.arch})`;
  const clientId = process.env.JOBTRACKER_GITHUB_CLIENT_ID || GITHUB_CLIENT_ID;
  if (args?.op === "info") return { about, canSend: Boolean(clientId) };
  if (args?.op === "open") return void (await shell.openExternal(issuePage(args.report, about)));
  if (!clientId) throw new Error("This build can't send reports itself. Open the report on GitHub instead.");
  if (!shared) {
    const { secretFile } = await import("./secrets.js");
    shared = new Feedback({ clientId, about, fetch: (u, init) => net.fetch(u, init), load: () => secretFile().get("github"), save: (v) => secretFile().set("github", v) });
  }
  switch (args?.op) {
    case "send": return shared.send(args.report);
    case "signedIn": return shared.signedIn();
    case "cancel": return shared.cancel();
    default: throw new Error(`Unknown feedback call "${args?.op}"`);
  }
}
