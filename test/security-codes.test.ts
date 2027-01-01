import { expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isCodeEmail, securityCode } from "../src/shared/code-email.js";
import type { MailMessage } from "../src/mail/types.js";

// Codes that application forms email (shared/code-email.ts, core/security-codes.ts).
const imap = { rows: [] as any[] };
vi.mock("imapflow", () => ({
  ImapFlow: class {
    on() {}
    async connect() {}
    async list() { return []; }
    async mailboxOpen() { return { uidValidity: 1, uidNext: 100 }; }
    async search(q: any) { return imap.rows.map((r) => r.uid).filter((uid) => !q.uid || uid >= Number(q.uid.split(":")[0]) || uid === imap.rows.at(-1).uid); }
    async fetchAll(uids: number[]) { return imap.rows.filter((r) => uids.includes(r.uid)); }
    async logout() {}
  },
}));

const home = fs.mkdtempSync(path.join(os.tmpdir(), "jt-codes-"));
process.env.JOBTRACKER_HOME = home;
process.env.JOBTRACKER_DATA_DIR = path.join(home, "data");
const db = await import("../src/core/db.js");
const emails = await import("../src/core/job-emails.js");
const q = await import("../src/core/queue.js");
const { pickCode, waitForSecurityCode } = await import("../src/core/security-codes.js");
const { readGmail } = await import("../src/mail/gmail.js");

const person = (db.listPeople() as any[])[0].id;
const add = (title: string, company: string) => (db.addJobs([{ title, company, url: `https://x.example/${title}` }], person) as any).jobs[0].id as number;
const [a, b, c] = [add("A", "Stripe"), add("B", "Stripe"), add("C", "Coinbase, Inc.")];
add("G", "Greenhouse");

const body = (code: string) => `Copy and paste this code into the security code field on your application:\n\n\n${code}\n\nAfter you enter the code, resubmit your application.\n\n© 2027 Greenhouse\n\n18 West 18th Street, 11th Floor, New York, NY 10011, USA`;
let n = 0;
const T = Date.parse("2027-01-01T12:00:00Z");
const mail = (company: string, code: string, seconds: number): MailMessage => ({
  messageId: `<${++n}>`, threadId: "t", fromName: "Greenhouse", fromAddress: "no-reply@us.greenhouse-mail.io", to: "ann@example.com",
  subject: `Security code for your application to ${company}`, receivedAt: new Date(T + seconds * 1000).toISOString(), body: body(code), link: "",
});
const found = (m: MailMessage) => ({ id: m.messageId, code: securityCode(m)!, at: Date.parse(m.receivedAt), from: m.fromAddress, subject: m.subject, message: m });

test("finds the code in an application's email, and never one for signing in", () => {
  expect(securityCode(mail("Stripe", "01234567", 0))).toBe("01234567");
  expect(securityCode(mail("Stripe", "aB3dEfGh", 0))).toBe("aB3dEfGh");
  expect(securityCode({ subject: "Verify your application", body: "Your verification code is 123-456. This code expires at 10:30." })).toBe("123456");
  expect(securityCode({ subject: "Your application", body: "The security code is required on the form." })).toBeNull();
  expect(securityCode({ subject: "Your verification code", body: "Use this code to sign in and see your application: 123456" })).toBeNull();
  expect(securityCode({ subject: "Your bank's security code", body: "Your code is 123456" })).toBeNull();
  expect(isCodeEmail({ subject: "Your application to Stripe", body: body("01234567") })).toBe(false);
});

test("a code belongs to the company it names, came after Submit, and is used for one job", () => {
  const job = (id: number) => db.getJob({ id }) as any;
  const list = [found(mail("Stripe", "11111111", -60)), found(mail("Stripe", "22222222", 5)), found(mail("Coinbase", "33333333", 6))];
  const used = new Map<string, number>();
  expect(pickCode(job(a), list, { since: T, used }).code?.code).toBe("22222222");
  expect(pickCode(job(c), list, { since: T, used }).code?.code).toBe("33333333");
  expect(pickCode(job(a), list, { since: T + 30_000, used }).code).toBeUndefined();
  used.set(list[1]!.id, a);
  expect(pickCode(job(b), list, { since: T, used }).code).toBeUndefined();
  // When Submit was pressed isn't known: the newest, unless another application there could be meant.
  expect(pickCode(job(a), list, { used }).code?.code).toBe("22222222");
  expect(pickCode(job(a), list, { others: [b], used }).problem).toContain(`#${b}`);
  // The employer is tracked by another name.
  const other = [found(mail("Athelas", "44444444", 5))];
  expect(pickCode(job(a), other, { since: T, used }).code?.code).toBe("44444444");
  expect(pickCode(job(a), other, { used }).code).toBeUndefined();
});

test("waits for the email, and says what to do when there is none", async () => {
  expect(await waitForSecurityCode(a)).toMatchObject({ found: false, retry: false, message: expect.stringContaining("No mailbox") });
  const account = emails.saveEmailAccount(person, "gmail", "ann@example.com");
  q.enqueueApplications(person, [a, b]);
  let reads = 0;
  const read = async () => (++reads === 3 ? [found(mail("Stripe", "55555555", 2))] : []);
  const at = new Date(T).toISOString();
  expect(await waitForSecurityCode(a, { requestedAt: at, pollMs: 1, read })).toMatchObject({ found: true, code: "55555555" });
  expect(await waitForSecurityCode(b, { requestedAt: at, pollMs: 1, waitMs: 5, read: async () => [] })).toMatchObject({ found: false, retry: true });
  // The secret isn't there in a test: a sign-in problem, told at once.
  expect(await waitForSecurityCode(a)).toMatchObject({ found: false, retry: false, message: expect.stringContaining("sign-in is missing") });
  // It is no news about the job, so it is kept to read but not to verify. Two Stripe applications are open: no job is assumed.
  expect(await emails.takeEmail(account, mail("Stripe", "66666666", 9))).toMatchObject({ kind: "other", review: "none", job_id: null, body: expect.stringContaining("66666666") });
  q.finishApplication(a, "ready", { proposed_salary: null });
  expect(await emails.takeEmail(account, mail("Stripe", "77777777", 9))).toMatchObject({ review: "none", job_id: a });
  // One kept without its text by an older version gets it, and no longer waits to be verified.
  const old = mail("Stripe", "88888888", 9);
  const { id } = (await emails.takeEmail(account, old)) as any;
  db.db.prepare("UPDATE job_emails SET body = '', review = 'pending', kind = 'next_step' WHERE id = ?").run(id);
  expect(await emails.takeEmail(account, old)).toBeNull();
  expect(emails.getJobEmail(id)).toMatchObject({ review: "none", kind: "other", body: expect.stringContaining("88888888") });
});

test("Gmail is read from a moment on, then only what is new, with a heading's own capitals", async () => {
  const row = (uid: number, seconds: number, code: string) => ({
    uid, internalDate: new Date(T + seconds * 1000), threadId: "t",
    source: `Message-ID: <g${uid}>\r\nSubject: Security code for your application to Stripe\r\nContent-Type: text/html\r\n\r\n<p>Copy and paste this code into the security code field on your application:</p>\r\n<h1>${code}</h1>`,
  });
  imap.rows = [row(1, -60, "oLd4oLd4"), row(2, 5, "aB3dE9fG")];
  const read = async (cursor: string) => {
    const codes: (string | null)[] = [];
    for await (const batch of readGmail({ address: "a@b.c", password: "p" }, cursor, new Date(T))) { codes.push(...batch.messages.map(securityCode)); cursor = batch.cursor; }
    return { codes, cursor };
  };
  const first = await read("");
  expect(first.codes).toEqual(["aB3dE9fG"]);
  expect((await read(first.cursor)).codes).toEqual([]);
  imap.rows.push(row(3, 9, "12345678"));
  expect((await read(first.cursor)).codes).toEqual(["12345678"]);
});

test("an email with a logo has its text, as Greenhouse's has", async () => {
  const html = '<html><body><img alt="Logo" src="cid:logo@x" /><p>Copy and paste this code into the security code field on your application:</p>\r\n<h1>aB3dE9fG</h1><p>After you enter the code, resubmit your application. é</p></body></html>';
  const related = `Content-Type: multipart/related; boundary="b"\r\n\r\n--b\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--b\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <logo@x>\r\n\r\niVBORw0KGgo=\r\n--b--\r\n`;
  const blank = `Content-Type: multipart/alternative; boundary="c"\r\n\r\n--c\r\nContent-Type: text/plain\r\n\r\n\r\n--c\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--c--\r\n`;
  imap.rows = [related, blank].map((source, i) => ({ uid: i + 1, internalDate: new Date(T + 1000), threadId: "t", source: Buffer.from(`Message-ID: <l${i}>\r\nSubject: Security code for your application to Stripe\r\nMIME-Version: 1.0\r\n${source}`) }));
  const got: MailMessage[] = [];
  for await (const batch of readGmail({ address: "a@b.c", password: "p" }, "", new Date(T))) got.push(...batch.messages);
  expect(got.map(securityCode)).toEqual(["aB3dE9fG", "aB3dE9fG"]);
  for (const m of got) expect(m.body).toMatch(/^Copy and paste[^]*é$/);
});
