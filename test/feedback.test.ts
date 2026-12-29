import { expect, test } from "vitest";
import { Feedback, issueFields, issuePage } from "../src/main/feedback.js";

// Bug reports and feature requests as GitHub issues (main/feedback.ts), against canned replies.
const report = { type: "bug" as const, title: " It crashes ", details: "When I click." };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function setup(replies: Response[], saved = "") {
  const calls: { url: string; body: any; auth?: string }[] = [];
  const store = { value: saved };
  const slept: number[] = [];
  const f = new Feedback({
    clientId: "Iv1.test", about: "JobTracker 1.2.3 on Test",
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as any).Authorization });
      return replies.shift()!;
    },
    load: async () => store.value || undefined,
    save: async (v) => void (store.value = v),
    sleep: async (ms) => void slept.push(ms),
  });
  return { f, calls, store, slept };
}
const DEVICE = () => reply(200, { device_code: "d", user_code: "AB-12", verification_uri: "https://github.com/login/device", interval: 5, expires_in: 900 });
const MADE = () => reply(201, { number: 7, html_url: "https://github.com/x/7" });

test("a report becomes a labelled issue that says its kind and the app's version", () => {
  expect(issueFields(report, "JobTracker 1.2.3")).toEqual({ title: "It crashes", labels: ["bug"], body: "**Bug report**\n\nWhen I click.\n\n---\nJobTracker 1.2.3" });
  expect(issueFields({ ...report, type: "feature" }, "")).toMatchObject({ labels: ["enhancement"], body: expect.stringContaining("Feature request") });
  expect(() => issueFields({ ...report, details: " " }, "")).toThrow("title and a description");
});

test("GitHub's own page is filled in, and its address stays short enough", () => {
  const url = new URL(issuePage(report, "v"));
  expect(url.pathname).toBe("/ianlee74/JobTracker/issues/new");
  expect(url.searchParams.get("title")).toBe("It crashes");
  expect(issuePage({ ...report, details: "é😀".repeat(5000) }, "v").length).toBeLessThanOrEqual(7000);
});

test("the first report signs in with a code; the next goes straight out", async () => {
  const { f, calls, store, slept } = setup([DEVICE(), reply(200, { error: "authorization_pending" }), reply(200, { error: "slow_down", interval: 10 }), reply(200, { access_token: "t1" }), MADE(), MADE()]);
  expect(await f.send(report)).toEqual({ signIn: { code: "AB-12", url: "https://github.com/login/device" } });
  await f.signedIn();
  expect(slept).toEqual([5000, 5000, 10000]);
  expect(JSON.parse(store.value)).toEqual({ access: "t1" });
  expect(await f.send(report)).toEqual({ sent: { number: 7, url: "https://github.com/x/7" } });
  await f.send(report);
  expect(calls.at(-1)).toMatchObject({ url: "https://api.github.com/repos/ianlee74/JobTracker/issues", auth: "Bearer t1", body: { title: "It crashes" } });
});

test("an expired sign-in is renewed, or else asked for again", async () => {
  const a = setup([reply(401, {}), reply(200, { access_token: "t2", refresh_token: "r2" }), MADE()], '{"access":"t1","refresh":"r1"}');
  expect(await a.f.send(report)).toHaveProperty("sent");
  expect(a.calls[1]!.body).toMatchObject({ grant_type: "refresh_token", refresh_token: "r1" });
  expect(a.calls[2]!.auth).toBe("Bearer t2");
  expect(JSON.parse(a.store.value)).toEqual({ access: "t2", refresh: "r2" });

  const b = setup([reply(401, {}), DEVICE()], '{"access":"t1"}');
  expect(await b.f.send(report)).toHaveProperty("signIn");
  expect(b.store.value).toBe("");
});

test("cancelling, refusing and a report GitHub won't take are told", async () => {
  const a = setup([DEVICE()]);
  await a.f.send(report);
  const waiting = a.f.signedIn();
  a.f.cancel();
  await expect(waiting).rejects.toThrow("cancelled");
  const b = setup([DEVICE(), reply(200, { error: "access_denied" })]);
  await b.f.send(report);
  await expect(b.f.signedIn()).rejects.toThrow("wasn't allowed");
  await expect(setup([reply(403, { message: "Blocked" })], '{"access":"t"}').f.send(report)).rejects.toThrow("403: Blocked");
});
