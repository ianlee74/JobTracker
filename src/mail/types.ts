export type MailProvider = "gmail" | "outlook";

export interface MailMessage {
  /** The Message-ID header, the same in every mailbox that has the email. */
  messageId: string;
  /** The conversation, as the mailbox groups it; '' when it doesn't. */
  threadId: string;
  fromName: string;
  fromAddress: string;
  to: string;
  subject: string;
  /** ISO time. */
  receivedAt: string;
  /** Plain text. */
  body: string;
  /** Opens the email in the mailbox's own web page; '' when there is no such link. */
  link: string;
}

/** Messages, oldest first, and the cursor that continues after them. */
export interface MailBatch {
  messages: MailMessage[];
  cursor: string;
}

/** The mailbox turned the sign-in down: only connecting it again helps. */
export class MailSignInError extends Error {}

/** How far back a first look, or Check again, goes. */
export const LOOKBACK_DAYS = 30;

export const lookbackStart = (now = Date.now()) => new Date(now - LOOKBACK_DAYS * 86_400_000);

/** Longer bodies are cut: the point of an employer's email is never that far down. */
export const MAX_BODY = 20_000;

export const cleanBody = (text: unknown) => String(text ?? "").replace(/\r\n/g, "\n").replace(/[ \t\u00a0\u200b-\u200f\u034f]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_BODY);
