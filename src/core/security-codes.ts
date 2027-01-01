import { setTimeout as sleep } from 'node:timers/promises';
import { getJob } from './db.js';
import { companiesNamedIn, listEmailAccounts } from './job-emails.js';
import { listQueue } from './queue.js';
import { getSecret } from './secrets.js';
import { securityCode } from '../shared/code-email.js';
import { mailSecretName, microsoftClientId } from '../mail/accounts.js';
import { readGmail } from '../mail/gmail.js';
import { readOutlook } from '../mail/outlook.js';
import { MailSignInError, type MailMessage } from '../mail/types.js';

// Some application forms (Greenhouse's, for one) email the applicant a code after Submit, and only
// take the application once it is entered. This finds that code in the person's connected
// mailboxes. The email says the company but not the job, so the assistant submits one
// application at a time per company (assistant-session.ts), and only an email that came after
// Submit counts. Only codes for applications are ever returned, never ones for signing in.

export interface CodeEmail { id: string; code: string; at: number; from: string; subject: string; message: MailMessage }

/** Mail servers keep whole seconds, and the PC's clock may be a little ahead. */
const SLACK_MS = 10_000;
/** How far back a code counts when it isn't known when Submit was pressed. */
const RECENT_MS = 15 * 60_000;

/** Codes already given, and for which job: an old one is never offered for another application. */
const given = new Map<string, number>();

/**
 * The code for this job among the emails, newest first. since: when Submit was pressed.
 * others: more jobs at the company whose forms are open, so without `since` several codes can't be told apart.
 */
export function pickCode(job: { id: number; company: string; person_id: number }, emails: CodeEmail[], { since, others = [], used = given }: { since?: number; others?: number[]; used?: Map<string, number> }): { code?: CodeEmail; problem?: string } {
  const fits = emails.filter((e) => {
    const usedFor = used.get(e.id);
    if (usedFor !== undefined && usedFor !== job.id) return false;
    if (since !== undefined && e.at < since - (usedFor === undefined ? SLACK_MS : 0)) return false;
    const named = companiesNamedIn(job.person_id, e.message);
    // One that names no tracked company counts only when it came right after Submit: the employer may be tracked by another name.
    return named.length ? named.includes(job.company) : since !== undefined;
  }).sort((a, b) => b.at - a.at);
  if (since === undefined && others.length && fits.length > 1) {
    return { problem: `${fits.length} codes came from ${job.company}, and ${others.map((id) => `#${id}`).join(', ')} at the same company ${others.length === 1 ? 'is' : 'are'} open too, so nobody can tell which code is for which application.` };
  }
  return { code: fits[0] };
}

type Mailbox = { provider: string; address: string; cursor: string; token?: string };

async function newCodes(box: Mailbox, since: Date): Promise<CodeEmail[]> {
  box.token ??= await getSecret(mailSecretName(box.provider, box.address));
  if (!box.token) throw new MailSignInError('The saved sign-in is missing.');
  // The monitor keeps the refresh token that is saved; the older one goes on working.
  const batches = box.provider === 'gmail'
    ? readGmail({ address: box.address, password: box.token }, box.cursor, since)
    : readOutlook({ clientId: microsoftClientId(), refreshToken: box.token, onRefreshToken: async (t) => { box.token = t; } }, box.cursor || JSON.stringify({ at: since.toISOString(), seen: [] }));
  const found: CodeEmail[] = [];
  for await (const batch of batches) {
    for (const m of batch.messages) {
      const code = securityCode(m);
      if (code) found.push({ id: m.messageId, code, at: Date.parse(m.receivedAt), from: m.fromAddress, subject: m.subject, message: m });
    }
    box.cursor = batch.cursor;
  }
  return found;
}

const ASK = 'Ask the person for the code.';

/**
 * Waits for the emailed code for one job's application. requestedAt: when Submit was pressed (ISO).
 * Returns within about waitMs, so that a client's own time limit isn't hit; it can be called again.
 */
export async function waitForSecurityCode(jobId: number, { requestedAt, waitMs = 45_000, pollMs = 4000, signal, read = newCodes }: { requestedAt?: string; waitMs?: number; pollMs?: number; signal?: AbortSignal; read?: typeof newCodes } = {}) {
  const job = getJob({ id: jobId });
  if (!job) throw new Error('Job not found');
  const since = requestedAt ? Date.parse(requestedAt) : undefined;
  if (Number.isNaN(since)) throw new Error('requested_at must be an ISO time');
  const boxes: Mailbox[] = listEmailAccounts(job.person_id).map((a) => ({ provider: a.provider, address: a.address, cursor: '' }));
  if (!boxes.length) return { found: false, retry: false, message: `No mailbox is connected in JobTracker (Settings → Email), so it can't look for the code. ${ASK}` };
  const others = listQueue(job.person_id).filter((q) => q.job_id !== job.id && q.company === job.company && ['in_progress', 'ready', 'needs_you'].includes(q.status)).map((q) => q.job_id);
  const from = new Date((since ?? Date.now() - RECENT_MS) - SLACK_MS);
  const emails: CodeEmail[] = [];
  const until = Date.now() + waitMs;
  for (;;) {
    const problems: string[] = [];
    let signedOut = 0;
    await Promise.all(boxes.map(async (box) => {
      try {
        emails.push(...await read(box, from));
      } catch (err) {
        if (err instanceof MailSignInError) signedOut++;
        problems.push(`${box.address}: ${err.message}`);
      }
    }));
    const { code, problem } = pickCode(job, emails, { since, others });
    if (problem) return { found: false, retry: false, message: `${problem} ${ASK}` };
    if (code) {
      given.set(code.id, job.id);
      return { found: true, code: code.code, received_at: new Date(code.at).toISOString(), from: code.from, subject: code.subject };
    }
    const over = signal?.aborted || Date.now() + pollMs > until;
    // A dropped connection is tried again; a refused sign-in won't get better.
    if (signedOut === boxes.length || (over && problems.length === boxes.length)) return { found: false, retry: false, message: `The mailbox couldn't be read (${problems.join('; ')}). ${ASK}` };
    if (over) {
      return { found: false, retry: true, message: `No code for ${job.company} has come to ${boxes.map((b) => b.address).join(' or ')} yet. Call this once more. If it still isn't there, ask the person for the code; it may be in the spam folder.` };
    }
    await sleep(pollMs);
  }
}
