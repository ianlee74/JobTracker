import { beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { statusFor } from "../src/shared/email-kinds.js";
import { searchJobs } from "../src/shared/job-search.js";
import { finishSignIn, readOutlook, startSignIn } from "../src/mail/outlook.js";
import { appPassword, gmailLink } from "../src/mail/gmail.js";
import { MailSignInError, type MailMessage } from "../src/mail/types.js";

const ai = { ready: false, generate: vi.fn() };
class NotConfiguredError extends Error {}
vi.mock("../src/providers/index.js", () => ({ generate: (r: any) => ai.generate(r), aiReady: async () => ai.ready, NotConfiguredError }));

const ME = "ann@example.com";
let n = 0;
const mail = (m: Partial<MailMessage>): MailMessage => ({
  messageId: `<${++n}@x>`, threadId: "", fromName: "Initech Careers", fromAddress: "no-reply@greenhouse.io", to: ME, subject: "Your application",
  receivedAt: `2026-12-${String(10 + n % 15).padStart(2, "0")}T10:00:00.000Z`, body: "", link: "", ...m,
});
const ACK = "Thank you for applying to Initech. We received your application for Engineer. If there is a match, we will contact you about next steps such as an interview.";
const REJECTION = "Thank you for applying to Initech. We have decided to move ahead with other candidates for the Engineer role.";
const INVITE = "Thanks for applying to Initech! We would like to schedule a call about the Engineer position. Please share your availability.";

async function open(jobs: any[] = [{ title: "Engineer", company: "Initech, Inc.", url: "https://initech.example/1" }]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-mail-"));
  process.env.JOBTRACKER_HOME = home;
  process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
  vi.resetModules();
  const db = await import("../src/core/db.js");
  const emails = await import("../src/core/job-emails.js");
  const person = (db.listPeople() as any[])[0].id;
  const ids = jobs.map((j) => (db.addJobs([j], person) as any).jobs[0].id);
  const account = emails.saveEmailAccount(person, "gmail", ME);
  const status = (i = 0) => (db.getJob({ id: ids[i] }) as any).status;
  return { db, emails, person, ids, account, status, take: (m: Partial<MailMessage>) => emails.takeEmail(account, mail(m)) as Promise<any> };
}

beforeEach(() => {
  ai.ready = false;
  ai.generate.mockReset();
});

describe("without an AI provider", () => {
  test("a confirmation counts at once; it needs no verifying", async () => {
    const { take, status, db, person } = await open();
    expect(await take({ body: ACK })).toMatchObject({ kind: "received", review: "none", status_before: "new", status_after: "Applied" });
    expect(status()).toBe("Applied");
    expect((db.listJobs({ personId: person }) as any[])[0]).toMatchObject({ email_kind: "received", email_review: "none", email_count: 1 });
  });

  test("a job passed on is matched when it is the only one, after any other", async () => {
    const passed = { title: "Engineer", company: "Initech", url: "https://initech.example/0", status: "Not Interested", rejection_reason: "Low Salary" };
    const only = await open([passed]);
    expect((await only.take({ body: REJECTION })).job_id).toBe(only.ids[0]);
    const both = await open([{ ...passed, url: "https://initech.example/1", status: "Interested" }, passed]);
    expect((await both.take({ body: REJECTION })).job_id).not.toBe(both.ids[1]);
  });

  test("anything else waits, and changes the job only once verified", async () => {
    const { take, status, emails, db, person } = await open();
    await take({ body: ACK });
    const invite = await take({ body: INVITE });
    expect(invite).toMatchObject({ kind: "next_step", review: "pending", verified_at: "" });
    expect(status()).toBe("Applied");
    expect((db.getStats({ personId: person }) as any).emailsToVerify).toBe(1);
    expect(emails.verifyEmail(invite.id)).toMatchObject({ review: "verified", verified_at: expect.stringMatching(/^20/), status_after: "Interviewing" });
    expect(status()).toBe("Interviewing");
    const no = await take({ body: REJECTION });
    expect(no.kind).toBe("rejected");
    emails.verifyEmail(no.id);
    expect(status()).toBe("Rejected");
    expect((db.getStats({ personId: person }) as any).emailsToVerify).toBe(0);
  });

  test("the person says where a next step moves the job, or that it stays", async () => {
    const { take, status, emails } = await open();
    await take({ body: ACK });
    const { id } = await take({ body: INVITE });
    expect(() => emails.verifyEmail(id, { status: "Nowhere" })).toThrow(/Invalid status/);
    expect(emails.getJobEmail(id).review).toBe("pending");
    expect(emails.verifyEmail(id, { status: null })).toMatchObject({ review: "verified", status_before: "", status_after: "" });
    expect(status()).toBe("Applied");
    expect(emails.verifyEmail(id, { status: "Withdrew" })).toMatchObject({ status_before: "Applied", status_after: "Withdrew" });
    expect(status()).toBe("Withdrew");
    // Changed their mind: what the email did is taken back, and the job stays there.
    expect(emails.verifyEmail(id, { status: null })).toMatchObject({ status_before: "", status_after: "" });
    expect(status()).toBe("Applied");
  });

  test("a job counts its emails to verify, also one behind a later email", async () => {
    const { take, emails, db, person } = await open();
    const listed = () => (db.listJobs({ personId: person }) as any[])[0];
    expect(listed().emails_to_verify).toBe(0);
    const invite = await take({ body: INVITE, receivedAt: "2026-12-01T10:00:00.000Z" });
    await take({ body: ACK, receivedAt: "2026-12-02T10:00:00.000Z" });
    expect(listed()).toMatchObject({ email_review: "none", emails_to_verify: 1 });
    emails.dismissEmail(invite.id);
    expect(listed().emails_to_verify).toBe(0);
  });

  test("an email is kept once, unrelated ones not at all", async () => {
    const { take, emails, person } = await open();
    const m = mail({ body: ACK });
    expect(await take(m)).toBeTruthy();
    expect(await take(m)).toBeNull();
    expect(await take({ body: "Your Initech order has shipped." })).toBeNull();
    expect(await take({ fromName: "Globex", body: "Thank you for applying to Globex." })).toBeNull();
    expect(emails.listJobEmails({ personId: person })).toHaveLength(1);
  });

  test("with two jobs at the company and no title, the person picks the job", async () => {
    const { take, emails, ids, status } = await open([
      { title: "Engineer", company: "Initech", url: "https://initech.example/1" },
      { title: "Designer", company: "Initech", url: "https://initech.example/2" },
    ]);
    const e = await take({ body: "Thank you for applying to Initech." });
    expect(e).toMatchObject({ job_id: null, review: "pending" });
    expect(() => emails.verifyEmail(e.id)).toThrow(/Choose the job/);
    emails.verifyEmail(e.id, { job_id: ids[1] });
    expect([status(0), status(1)]).toEqual(["new", "Applied"]);
  });

  test("suggests jobs at the sender's company, the one named first, and not one only mentioned", async () => {
    const { take, emails, ids } = await open([
      { title: "Designer", company: "Initech, Inc.", url: "https://initech.example/1" },
      { title: "Data Engineer", company: "Initech, Inc.", url: "https://initech.example/2" },
      { title: "Writer", company: "Globex", url: "https://globex.example/1" },
      { title: "Cook", company: "Hooli", url: "https://hooli.example/1" },
    ]);
    ai.ready = true;
    ai.generate.mockResolvedValue({ text: '{"about_application":true,"job_id":null,"kind":"other","reason":""}' });
    const e = await take({ body: "About your application as a data engineer. Globex is a customer of ours." });
    expect(emails.suggestJobs(e.id)).toEqual({ jobs: [ids[1], ids[0]], assumed: { id: ids[1], why: "title" } });
    const f = await take({ fromName: "Recruiting", subject: "Your application", body: "Globex got your application." });
    expect(emails.suggestJobs(f.id).jobs).toEqual([ids[2]]);
    expect(() => emails.suggestJobs(9999)).toThrow(/No such email/);
  });

  test("knows a company by its short name, and not by the hiring service that sent the email", async () => {
    const { take, emails, db, ids, status } = await open([
      { title: "Engineering Manager, Americas", company: "Ashby", url: "https://ashby.example/1" },
      { title: "Staff Software Engineer", company: "Rula Health", url: "https://rula.example/1" },
      { title: "Senior Forward Deployed Engineer, Applied AI", company: "Rula Health", url: "https://rula.example/2" },
      { title: "Buyer", company: "General Motors", url: "https://gm.example/1" },
    ]);
    db.upsertCompany("Ashby", { website: "https://www.ashbyhq.com" });
    const from = { fromName: "Rula Talent Team", fromAddress: "no-reply@ashbyhq.com", subject: "Thanks for applying to Rula!" };
    const vague = await take({ ...from, body: "Thank you for applying. In general, we reply within a week." });
    expect(vague).toMatchObject({ job_id: null, review: "pending" });
    expect(emails.suggestJobs(vague.id)).toEqual({ jobs: [ids[2], ids[1]], assumed: null });
    const titled = await take({ ...from, body: "We received your application for Senior Forward Deployed Engineer, Applied AI." });
    expect(titled).toMatchObject({ job_id: ids[2], review: "none" });
    expect(status(2)).toBe("Applied");
    // Ashby's own hiring still counts.
    const own = await take({ ...from, fromName: "Ashby Careers", subject: "Thanks for applying to Ashby", body: "Thank you for applying." });
    expect(own.job_id).toBe(ids[0]);
  });

  test("a short name alone never settles which job it is", async () => {
    const { take, emails, ids, status } = await open([{ title: "Engineer", company: "Apollo Health", url: "https://a.example/1" }]);
    const e = await take({ fromName: "Apollo", subject: "Thanks for applying to Apollo", body: "Thank you for applying." });
    expect(e).toMatchObject({ job_id: null, review: "pending" });
    expect(emails.suggestJobs(e.id)).toEqual({ jobs: [ids[0]], assumed: null });
    expect(status()).toBe("new");
  });

  test("a correction or a dismissal takes back what the email did", async () => {
    const { take, emails, status, ids } = await open();
    const e = await take({ body: ACK });
    expect(emails.verifyEmail(e.id, { kind: "rejected" })).toMatchObject({ status_before: "new", status_after: "Rejected" });
    expect(status()).toBe("Rejected");
    emails.dismissEmail(e.id);
    expect(status()).toBe("new");
    expect(emails.listJobEmails({ jobId: ids[0] })).toEqual([]);
    expect(emails.restoreEmail(e.id).review).toBe("pending");
  });

  test("a status changed by hand since is left alone", async () => {
    const { take, emails, status, db, ids } = await open();
    const e = await take({ body: ACK });
    db.updateJob({ id: ids[0] }, { status: "Withdrew" });
    emails.dismissEmail(e.id);
    expect(status()).toBe("Withdrew");
  });

  test("the person's own replies join a conversation that is already kept", async () => {
    const { take, emails, ids } = await open();
    expect(await take({ fromAddress: ME, threadId: "t1", body: "Hello Initech, I applied" })).toBeNull();
    await take({ threadId: "t1", body: INVITE });
    expect(await take({ fromAddress: ME, threadId: "t1", body: "Tuesday works" })).toMatchObject({ kind: "sent", review: "none", job_id: ids[0] });
    expect(emails.listJobEmails({ jobId: ids[0] })).toHaveLength(2);
    expect(() => emails.verifyEmail(emails.listJobEmails({ jobId: ids[0] }).find((e) => e.kind === "sent").id)).toThrow();
  });

  test("another person's job can't be picked, and deleting a job takes its emails", async () => {
    const { take, emails, db, ids, person } = await open();
    const e = await take({ body: REJECTION });
    const bob = db.addPerson("Bob") as any;
    const theirs = (db.addJobs([{ title: "X", company: "Y", url: "https://y.example" }], bob.id) as any).jobs[0].id;
    expect(() => emails.verifyEmail(e.id, { job_id: theirs })).toThrow(/No such job/);
    expect(emails.getJobEmail(e.id).review).toBe("pending");
    db.deleteJob({ id: ids[0] });
    expect(emails.listJobEmails({ personId: person })).toEqual([]);
  });
});

describe("with an AI provider", () => {
  const says = (v: any) => ai.generate.mockResolvedValue({ text: `Here: ${JSON.stringify(v)}` });

  test("its verdict is used, only for jobs it was given", async () => {
    ai.ready = true;
    const { take, ids } = await open();
    says({ about_application: true, job_id: ids[0], kind: "next_step", reason: "They want a call by Friday." });
    expect(await take({ body: "Initech recruiter here, about your application" })).toMatchObject({ kind: "next_step", reason: "They want a call by Friday.", sorted_by: "ai", job_id: ids[0] });
    says({ about_application: true, job_id: 9999, kind: "rejected", reason: "" });
    expect(await take({ body: "Initech, about your application" })).toMatchObject({ job_id: null, review: "pending" });
    says({ about_application: false, job_id: null, kind: null, reason: "" });
    expect(await take({ body: "New roles at Initech" })).toBeNull();
  });

  test("an email that names no job goes to the only one applied to there", async () => {
    ai.ready = true;
    const { take, emails, db, ids, status } = await open([
      { title: "Sr. Software Engineer II", company: "Smartsheet", url: "https://s.example/1" },
      { title: "Solutions Architect", company: "Smartsheet", url: "https://s.example/2" },
      { title: "Forward Deployed Engineer", company: "Smartsheet", url: "https://s.example/3" },
    ]);
    const from = { fromName: "", fromAddress: "no-reply@us.greenhouse-mail.io", subject: "Thank you for applying to Smartsheet", body: "Thank you for applying. We received your application." };
    const verdict = { about_application: true, job_id: null, names_job: false, kind: "received", reason: "Smartsheet has your application." };
    // None applied to yet: nothing to go by.
    says(verdict);
    const early = await take(from);
    expect(early).toMatchObject({ job_id: null, review: "pending" });
    expect(emails.suggestJobs(early.id).assumed).toBeNull();
    db.updateJob({ id: ids[0] }, { status: "Applied" });
    expect(emails.suggestJobs(early.id).assumed).toEqual({ id: ids[0], why: "applied" });
    expect(await take(from)).toMatchObject({ job_id: ids[0], review: "none", reason: expect.stringContaining("only job there you've applied for") });
    // Anything but a confirmation still waits, with its job.
    says({ ...verdict, kind: "rejected" });
    expect(await take({ ...from, body: REJECTION })).toMatchObject({ job_id: ids[0], review: "pending" });
    expect(status()).toBe("Applied");
    // It names a job, only not one on the list.
    says({ ...verdict, names_job: true });
    expect(await take(from)).toMatchObject({ job_id: null, review: "pending" });
    // Applied to two: the person says which.
    db.updateJob({ id: ids[1] }, { status: "Rejected" });
    says(verdict);
    expect(await take(from)).toMatchObject({ job_id: null, review: "pending" });
  });

  test("email that names none of the person's companies never reaches it", async () => {
    ai.ready = true;
    const { take } = await open();
    await take({ fromName: "Clinic", fromAddress: "a@clinic.example", subject: "Results", body: "Your role in recovery" });
    expect(ai.generate).not.toHaveBeenCalled();
  });

  test("a 'received' whose wording is a rejection still waits for the person", async () => {
    ai.ready = true;
    const { take, ids, status } = await open();
    says({ about_application: true, job_id: ids[0], kind: "received", reason: "" });
    expect((await take({ body: REJECTION })).review).toBe("pending");
    expect(status()).toBe("new");
  });

  test("an unreadable answer falls back to the wording; no provider stops the check", async () => {
    ai.ready = true;
    const { take, emails, person } = await open();
    ai.generate.mockResolvedValue({ text: "no idea" });
    expect(await take({ body: REJECTION })).toMatchObject({ kind: "rejected", sorted_by: "rules" });
    ai.generate.mockRejectedValue(new NotConfiguredError("usage limit"));
    await expect(take({ body: REJECTION })).rejects.toThrow("usage limit");
    expect(emails.listJobEmails({ personId: person })).toHaveLength(1);
  });
});

test("jobs are found by company, title or both", () => {
  const jobs = [
    { id: 1, company: "Acme", title: "Globex Liaison" },
    { id: 2, company: "Globex, Inc.", title: "Senior Engineer" },
    { id: 3, company: "Café Olé", title: "Engineer" },
  ];
  const found = (q: string) => searchJobs(jobs, q).map((j) => j.id);
  expect(found("globex")).toEqual([2, 1]);
  expect(found("ENGINEER glob")).toEqual([2]);
  expect(found("cafe")).toEqual([3]);
  expect(found("gin")).toEqual([2, 3]);
  expect(found("#3")).toEqual([3]);
  expect(found("nothing")).toEqual([]);
  expect(found("  ")).toEqual([]);
});

test("an email never moves a job back", () => {
  expect(statusFor("received", "Interviewing")).toBeNull();
  expect(statusFor("next_step", "Rejected")).toBeNull();
  expect(statusFor("rejected", "Withdrew")).toBeNull();
  expect(statusFor("closed", "Applied")).toBe("No Longer Available");
  expect(statusFor("other", "Applied")).toBeNull();
});

test("Gmail links and app passwords", () => {
  expect(gmailLink(ME, "1278455344230334865")).toBe("https://mail.google.com/mail/?authuser=ann%40example.com#all/11bdfc5cae0c8191");
  expect(gmailLink(ME, undefined)).toBe("");
  expect(appPassword("abcd efgh ijkl mnop")).toBe("abcdefghijklmnop");
});

describe("Outlook", () => {
  const reply = (body: any, status = 200) => new Response(JSON.stringify(body), { status });
  const item = (id: string, at: string) => ({
    id, internetMessageId: `<${id}>`, conversationId: "c", subject: "Hi", receivedDateTime: at, webLink: "https://outlook.live.com/owa/?ItemID=" + id, isDraft: false,
    from: { emailAddress: { name: "Initech", address: "HR@Initech.example" } }, toRecipients: [{ emailAddress: { address: ME } }], body: { content: "Hello\r\n\r\n\r\n\r\nthere" },
  });

  test("signing in waits for the person", async () => {
    const answers = [
      reply({ user_code: "ABC", verification_uri: "https://microsoft.com/devicelogin", device_code: "d", interval: 0.001, expires_in: 900 }),
      reply({ error: "authorization_pending" }, 400),
      reply({ access_token: "a", refresh_token: "r" }),
      reply({ mail: "Ann@Example.com" }),
    ];
    const http = vi.fn(async () => answers.shift()!) as any;
    const code = await startSignIn("client", http);
    expect(code.userCode).toBe("ABC");
    expect(await finishSignIn("client", code, new AbortController().signal, http)).toEqual({ address: ME, refreshToken: "r" });
  });

  test("reads page by page and doesn't repeat the last second", async () => {
    const urls: string[] = [];
    const pages = [
      { value: [item("1", "2026-12-01T10:00:00Z"), item("2", "2026-12-01T10:00:05Z")], "@odata.nextLink": "https://graph.microsoft.com/next" },
      { value: [item("3", "2026-12-01T10:00:05Z"), { ...item("4", "2026-12-01T10:00:06Z"), isDraft: true }] },
      { value: [item("2", "2026-12-01T10:00:05Z"), item("3", "2026-12-01T10:00:05Z"), item("5", "2026-12-01T10:00:05Z")] },
    ];
    const http = (async (url: string) => {
      if (url.includes("/token")) return reply({ access_token: "a", refresh_token: "r2" });
      urls.push(decodeURIComponent(url));
      return reply(pages.shift());
    }) as any;
    const onRefreshToken = vi.fn(async () => {});
    const read = async (cursor: string) => {
      const got: any[] = [];
      for await (const b of readOutlook({ clientId: "c", refreshToken: "r", onRefreshToken }, cursor, http)) { got.push(...b.messages); cursor = b.cursor; }
      return { got, cursor };
    };
    const first = await read("");
    expect(first.got.map((m) => m.messageId)).toEqual(["<1>", "<2>", "<3>"]);
    expect(first.got[0]).toMatchObject({ fromAddress: "hr@initech.example", body: "Hello\n\nthere", link: "https://outlook.live.com/owa/?ItemID=1" });
    expect(onRefreshToken).toHaveBeenCalledWith("r2");
    const second = await read(first.cursor);
    expect(urls.at(-1)).toContain("ge+2026-12-01T10:00:05.000Z");
    expect(second.got.map((m) => m.messageId)).toEqual(["<5>"]);
  });

  test("an ended sign-in says so", async () => {
    const http = (async () => reply({ error: "invalid_grant", error_description: "expired" }, 400)) as any;
    await expect(readOutlook({ clientId: "c", refreshToken: "r", onRefreshToken: async () => {} }, "", http).next()).rejects.toBeInstanceOf(MailSignInError);
  });
});
