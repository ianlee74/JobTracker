import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { cleanBody, lookbackStart, MailSignInError, type MailBatch, type MailMessage } from "./types.js";

/**
 * Gmail over IMAP with an app password, read only. Google's own API would need a Google Cloud
 * project and a review of the app for reading mail; an app password needs neither, and can be
 * taken back in the Google account at any time.
 */
const BATCH = 25;
const MAX_SOURCE = 512 * 1024; // the text comes before any attachment

export interface GmailLogin {
  address: string;
  password: string;
  /** Another server, for tests. */
  server?: { host: string; port: number; secure: boolean; tls?: Record<string, unknown> };
}

/** Google shows the app password in groups of four; the spaces aren't part of it. */
export const appPassword = (text: string) => text.replace(/\s+/g, "");

async function connect({ address, password, server }: GmailLogin): Promise<ImapFlow> {
  const client = new ImapFlow({ ...(server ?? { host: "imap.gmail.com", port: 993, secure: true }), auth: { user: address, pass: appPassword(password) }, logger: false });
  // Without a listener a dropped connection would end the app; the command under way rejects too.
  client.on("error", () => {});
  try {
    await client.connect();
  } catch (err) {
    if (err.authenticationFailed) throw new MailSignInError("Gmail didn't accept the address and app password.");
    throw new Error(`Couldn't reach Gmail: ${err.message}`);
  }
  return client;
}

/** Throws unless the login works. */
export async function checkGmail(login: GmailLogin) {
  const client = await connect(login);
  await client.logout().catch(() => {});
}

/** Gmail's web address for one email. ids come as decimal numbers and the page wants hexadecimal. */
export function gmailLink(address: string, emailId?: string): string {
  if (!emailId || !/^\d+$/.test(emailId)) return "";
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address)}#all/${BigInt(emailId).toString(16)}`;
}

/** The parser prints headings in capitals. A code in one may tell capitals from small letters, so they get their own spelling back. */
export function ownCase(text: string, html: string): string {
  const lower = html.toLowerCase();
  return text.replace(/^[^a-z\n]*[A-Z][^a-z\n]*$/gm, (line) => {
    const at = lower.indexOf(line.trim().toLowerCase());
    return at < 0 ? line : html.slice(at, at + line.trim().length);
  });
}

/** An email's HTML as text. The parser does this only for an email that is nothing but HTML, not for one that comes with a logo or an empty text part. */
async function htmlText(html: string): Promise<string> {
  if (!html) return "";
  const alone = `Content-Type: text/html; charset=utf-8\r\n\r\n${html.replace(/<img\b[^>]*>/gi, "")}`;
  return (await simpleParser(alone, { skipImageLinks: true })).text ?? "";
}

async function toMessage(address: string, m: any): Promise<MailMessage> {
  const mail = await simpleParser(m.source ?? "", { skipImageLinks: true });
  const html = mail.html || "";
  const from = mail.from?.value[0];
  const to = [mail.to ?? []].flat().map((t) => t.text).join(", ");
  return {
    messageId: mail.messageId ?? `gmail:${m.emailId ?? m.uid}`,
    threadId: m.threadId ?? "",
    fromName: from?.name ?? "",
    fromAddress: (from?.address ?? "").toLowerCase(),
    to,
    subject: mail.subject ?? "",
    receivedAt: new Date(m.internalDate ?? mail.date ?? Date.now()).toISOString(),
    body: cleanBody(mail.text?.trim() && !html ? mail.text : ownCase(mail.text?.trim() ? mail.text : await htmlText(html), html)),
    link: gmailLink(address, m.emailId),
  };
}

/** Email since the cursor, or without one since `since`, the look-back start. All Mail, so archived and sent email counts. */
export async function* readGmail(login: GmailLogin, cursor: string, since = lookbackStart()): AsyncGenerator<MailBatch> {
  const client = await connect(login);
  try {
    const boxes = await client.list();
    const box = boxes.find((b) => b.specialUse === "\\All")?.path ?? "INBOX";
    const opened = await client.mailboxOpen(box, { readOnly: true });
    const validity = `${box}:${opened.uidValidity}`;
    let last = 0;
    try {
      const c = JSON.parse(cursor);
      // Message numbers only mean something while the server says so.
      if (c.validity === validity) last = Number(c.uid) || 0;
    } catch {}
    const found = await client.search(last ? { uid: `${last + 1}:*` } : { since }, { uid: true });
    // "N:*" always includes the newest message, also when it is older than N.
    let uids = (found || []).filter((uid) => uid > last).sort((a, b) => a - b);
    if (!last && uids.length) {
      // The search goes by whole days.
      const dated = await client.fetchAll(uids, { uid: true, internalDate: true }, { uid: true });
      const old = new Set(dated.filter((r) => r.internalDate && new Date(r.internalDate) < since).map((r) => r.uid));
      uids = uids.filter((uid) => !old.has(uid));
    }
    if (!last && !uids.length) yield { messages: [], cursor: JSON.stringify({ validity, uid: opened.uidNext - 1 }) };
    for (let i = 0; i < uids.length; i += BATCH) {
      const part = uids.slice(i, i + BATCH);
      const rows = await client.fetchAll(part, { uid: true, internalDate: true, threadId: true, source: { maxLength: MAX_SOURCE } }, { uid: true });
      const messages = await Promise.all(rows.map((r) => toMessage(login.address, r)));
      messages.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
      yield { messages, cursor: JSON.stringify({ validity, uid: part.at(-1) }) };
    }
  } finally {
    await client.logout().catch(() => client.close());
  }
}
