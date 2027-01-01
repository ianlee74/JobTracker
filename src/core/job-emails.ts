import { db, getJob, getPerson, updateJob } from './db.js';
import { loadSkill } from './generate.js';
import { aiReady, generate, NotConfiguredError } from '../providers/index.js';
import { EMAIL_KINDS, isIncomingKind, statusFor, type EmailKind } from '../shared/email-kinds.js';
import { isCodeEmail } from '../shared/code-email.js';
import { plain } from '../shared/job-search.js';
import type { MailMessage, MailProvider } from '../mail/types.js';

// Employers' emails about a person's applications: which job each is about, what it says, and
// what it does to the job. A confirmation that the application arrived counts at once. Anything
// else waits for the person to verify it, and only then changes the job's status. Emails are kept
// with their text, so the history outlives the mailbox.

const SKILL = 'classify-job-email';

export interface Verdict { kind: EmailKind; job_id: number | null; reason: string; by: 'ai' | 'rules'; /** The AI found nothing in the email that says which job. */ unnamed?: boolean }

const compact = (text) => plain(text).replace(/ /g, '');

/** A company's name as an email would write it: no "(YC W21)", no "Inc.". */
function companyName(name) {
  const words = plain(String(name ?? '').replace(/\([^)]*\)/g, ' ')).split(' ');
  if (words.length > 1 && words[0] === 'the') words.shift();
  while (words.length > 1 && /^(?:inc|incorporated|llc|ltd|limited|corp|corporation|co|company|gmbh|plc|lp|llp)$/.test(words.at(-1)!)) words.pop();
  return words.join(' ');
}

const hostOf = (url) => { try { return new URL(/^https?:/.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Services that send employers' emails for them: their address says nothing about the employer.
const HIRING_SERVICES = new Set(('ashbyhq.com greenhouse.io greenhouse-mail.io lever.co workday.com myworkday.com icims.com smartrecruiters.com '
  + 'workable.com workablemail.com jobvite.com bamboohr.com breezy.hr breezy-mail.com teamtailor.com teamtailor-mail.com recruitee.com rippling.com '
  + 'gem.com successfactors.com successfactors.eu taleo.net oraclecloud.com ultipro.com ukg.com paylocity.com paycomonline.net adp.com dayforce.com '
  + 'applytojob.com jazzhr.com personio.de personio.com pinpointhq.com comeet.co comeet-notifications.com dover.com '
  + 'indeed.com indeedemail.com linkedin.com ziprecruiter.com glassdoor.com wellfound.com').split(' '));

// Words around a company's name in a sender's name or address, not part of it.
const SENDER_WORDS = /^(?:the|at|from|via|of|and|no|not|reply|noreply|donotreply|do|talent|acquisition|people|team|teams|careers?|jobs?|recruit(?:ing|ment|er|ers)?|hiring|hr|human|resources|notifications?|applications?|applicants?|candidates?|support|info|hello|mail|email|gmail|outlook|hotmail|yahoo|icloud)$/;

/** What an email calls its employer, when that is all a name says: "Rula" for "Rula Talent Team" and "Thanks for applying to Rula!". */
function namesSaid(m: Pick<MailMessage, 'fromName' | 'fromAddress' | 'subject'>, service: boolean): string[] {
  const [local = '', domain = ''] = m.fromAddress.split('@');
  const said = [m.fromName, local, service ? '' : domain.split('.').at(-2)];
  for (const [, name] of m.subject.matchAll(/\b(?:to|at|with|from|joining)\s+((?:[A-Z0-9][\w&.'’-]*\s*)+)/g)) said.push(name);
  return said.map(name => {
    const words = companyName(name).split(' ');
    while (words.length && SENDER_WORDS.test(words[0])) words.shift();
    while (words.length && SENDER_WORDS.test(words.at(-1)!)) words.pop();
    return words.join(' ');
  }).filter(name => name.length > 2);
}

// Words an email about an application has. Keeps receipts and newsletters away from the AI.
const JOB_WORDS = /\b(?:appl(?:y|ied|ying|ication|icant)|interview|position|role|candida(?:te|cy)|recruit\w*|hiring|talent|assessment|offer|resume)\b/i;

/**
 * The person's jobs at the companies an email names or comes from, the ones applied to first
 * and the ones passed on last.
 * upfront: the sender or the subject says the company, not only the text.
 * job.short_name: they say only the start of its name, so it may be another company.
 */
function jobsNamedIn(personId: number, m: Pick<MailMessage, 'fromName' | 'fromAddress' | 'subject' | 'body'>): { job: any; upfront: boolean }[] {
  const jobs = db.prepare(`SELECT jobs.id, jobs.title, jobs.company, jobs.status, c.website FROM jobs LEFT JOIN companies c ON c.name = jobs.company
    WHERE person_id = ? AND status != 'Duplicate'
    ORDER BY CASE WHEN status = 'Not Interested' THEN 2 WHEN status IN ('new', 'Interested', 'No Longer Available') THEN 1 ELSE 0 END, jobs.id DESC`).all(personId);
  const head = ` ${plain(`${m.fromName} ${m.subject}`)} `;
  const text = ` ${plain(`${m.fromName} ${m.subject} ${m.body}`)} `;
  const [local = '', domain = ''] = m.fromAddress.toLowerCase().split('@');
  const service = HIRING_SERVICES.has(domain.split('.').slice(-2).join('.'));
  const labels = new Set([compact(local), ...(service ? [] : domain.split('.').slice(0, -1).map(compact))]);
  const said = namesSaid(m, service);
  return jobs.flatMap(job => {
    const name = companyName(job.company);
    if (!name) return [];
    const site = job.website ? hostOf(job.website) : '';
    const full = Boolean(labels.has(compact(name)) || (site && !service && (domain === site || domain.endsWith(`.${site}`))) || head.includes(` ${name} `));
    const short = !full && said.some(n => name.startsWith(`${n} `));
    return full || short || text.includes(` ${name} `) ? [{ job: { ...job, short_name: short }, upfront: full || short }] : [];
  });
}

/**
 * The tracked companies an email is from: those the subject or the sender's own domain says, else
 * those the text names. The sender's name isn't looked at, since a hiring service puts its own there,
 * as it does in the copyright line.
 */
export function companiesNamedIn(personId: number, m: MailMessage): string[] {
  const head = jobsNamedIn(personId, { fromName: '', fromAddress: m.fromAddress, subject: m.subject, body: '' });
  const named = head.length ? head : jobsNamedIn(personId, { fromName: '', fromAddress: '', subject: '', body: m.body.replace(/^.*(?:©|\bcopyright\b).*$/gim, '') });
  return [...new Set<string>(named.map(n => n.job.company))];
}

/** The person's jobs an email could be about, the ones applied to first. */
export function jobsForEmail(personId: number, m: MailMessage): any[] {
  if (!JOB_WORDS.test(`${m.subject}\n${m.body}`)) return [];
  return jobsNamedIn(personId, m).map(n => n.job).slice(0, 20);
}

// The person applied to a job that is, or was, in one of these.
const APPLIED = ['Applied', 'No Response', 'Interviewing', 'Offer', 'Accepted', 'Declined Offer', 'Rejected', 'Withdrew'];

/** The only job applied to at the one company an email is from, null when that isn't just one. */
function onlyApplied(named: { job: any; upfront: boolean }[]) {
  const theirs = named.filter(n => n.upfront).map(n => n.job);
  if (new Set(theirs.map(j => j.company)).size !== 1) return null;
  const applied = theirs.filter(j => APPLIED.includes(j.status));
  return applied.length === 1 ? applied[0] : null;
}

/**
 * The few jobs to offer the person for a kept email, likeliest first. A company only the text
 * mentions counts when no company is upfront, or when the text has the job's title too.
 * assumed: the one to choose beforehand, because the email has its title or it is the only one applied to.
 */
export function suggestJobs(id: number): { jobs: number[]; assumed: { id: number; why: 'title' | 'applied' } | null } {
  const email = getJobEmail(id);
  if (!email) throw new Error('No such email');
  const named = jobsNamedIn(email.person_id, { fromName: email.from_name, fromAddress: email.from_address, subject: email.subject, body: email.body });
  const text = ` ${plain(`${email.subject} ${email.body}`)} `;
  // 2: the whole title is there. Less than that: how much of it is.
  const titled = (job) => {
    const title = plain(job.title);
    if (!title) return 0;
    if (text.includes(` ${title} `)) return 2;
    const words = title.split(' ');
    return words.filter(w => text.includes(` ${w} `)).length / words.length;
  };
  const anyUpfront = named.some(n => n.upfront);
  const jobs = named.map(n => ({ ...n, titled: titled(n.job) }))
    .filter(n => n.upfront || !anyUpfront || n.titled === 2)
    .sort((a, b) => Number(b.upfront) - Number(a.upfront) || b.titled - a.titled);
  const exact = jobs.filter(n => n.upfront && n.titled === 2);
  const applied = exact.length ? null : onlyApplied(named);
  return {
    jobs: jobs.slice(0, 8).map(n => n.job.id),
    assumed: exact.length === 1 ? { id: exact[0].job.id, why: 'title' } : applied ? { id: applied.id, why: 'applied' } : null
  };
}

// Plain wording, for when no AI provider is on, and to double-check a "received" from the AI.
const RULES: [EmailKind, RegExp][] = [
  ['rejected', /\b(?:not (?:be )?(?:mov(?:e|ing)|proceed(?:ing)?|progress(?:ing)?) (?:forward|ahead|with|further)|(?:other|another) (?:candidate|applicant)s?|not (?:been )?selected|regret to inform|no longer (?:being )?(?:considered|under consideration)|decided (?:not to|to pursue other|to go (?:in )?(?:a|another) different)|not (?:a|the right) (?:fit|match) (?:at this time|for this))/i],
  ['closed', /\b(?:position|role|job|requisition|opening) (?:has been|is|was) (?:now )?(?:filled|closed|cancel+ed|(?:put |placed )?on hold)\b/i],
  ['offer', /\b(?:offer letter|pleased to (?:offer|extend)|extend(?:ing)? (?:you )?an offer|offer of employment)\b/i],
  ['next_step', /\b(?:(?:we|i)(?: would|['’]d) (?:like|love) to (?:schedule|invite|move|speak|talk|meet|set up|learn more|chat)|invite you to|(?:share|send|let (?:us|me) know) your availability|(?:book|pick|choose|select) a time|calendly\.com|complete (?:the|this|your|an?) (?:\w+ )?(?:assessment|challenge|test)|your (?:upcoming )?interview (?:is|has been|with)|interview (?:confirmation|invitation))/i],
  ['received', /\b(?:thank(?:s| you) for (?:applying|your (?:application|interest)|submitting)|(?:received|got) your (?:application|resume)|application (?:has been |was )?(?:successfully )?(?:received|submitted|sent)|your application (?:to|for|was sent))/i],
];

export function kindByWording(m: MailMessage): EmailKind | null {
  const text = `${m.subject}\n${m.body}`.replace(/\s+/g, ' ');
  return RULES.find(([, re]) => re.test(text))?.[0] ?? null;
}

function byRules(m: MailMessage, jobs: any[]): Verdict | null {
  const kind = kindByWording(m);
  if (!kind) return null;
  const text = ` ${plain(`${m.subject} ${m.body}`)} `;
  const named = jobs.filter(j => text.includes(` ${plain(j.title)} `));
  const pick = named.length === 1 ? named[0] : jobs.length === 1 && !jobs[0].short_name ? jobs[0] : null;
  return { kind, job_id: pick?.id ?? null, reason: '', by: 'rules' };
}

/** The model's reply as a verdict, null when the email isn't about an application; throws when it can't be read. */
export function parseVerdict(text: string, jobs: any[]): Verdict | null {
  const v = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  if (v.about_application === false) return null;
  if (!isIncomingKind(v.kind)) throw new Error(`Unknown kind "${v.kind}"`);
  const job = jobs.find(j => j.id === Number(v.job_id));
  return { kind: v.kind, job_id: job?.id ?? null, reason: String(v.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, 300), by: 'ai', unnamed: v.names_job === false };
}

/** What an email says and about which of the jobs. null: not about an application. */
export async function classify(m: MailMessage, jobs: any[]): Promise<Verdict | null> {
  if (!(await aiReady())) return byRules(m, jobs);
  const skill = await loadSkill(SKILL);
  try {
    const { text } = await generate({
      system: skill.instructions,
      blocks: [{ type: 'text', text: `# The email\n\nFrom: ${m.fromName} <${m.fromAddress}>\nReceived: ${m.receivedAt}\nSubject: ${m.subject}\n\n${m.body.slice(0, 8000)}` }],
      instruction: `# The jobs\n\n${jobs.map(j => `- ${j.id}: ${j.title} at ${j.company} (${j.status})`).join('\n')}\n\nSort the email.`,
      web: 'none',
      webUses: 0,
      skillModel: skill.model,
      what: 'to sort this email'
    });
    return parseVerdict(text, jobs);
  } catch (err) {
    // No provider could answer now: the check stops here and this email is read again next time.
    if (err instanceof NotConfiguredError) throw err;
    console.error(`[email] The AI couldn't sort an email: ${err.message}`);
    return byRules(m, jobs);
  }
}

// ---- Accounts ----

export function listEmailAccounts(personId?: number): any[] {
  return personId == null
    ? db.prepare('SELECT * FROM email_accounts ORDER BY id').all()
    : db.prepare('SELECT * FROM email_accounts WHERE person_id = ? ORDER BY id').all(personId);
}

export const getEmailAccount = (id: number) => db.prepare('SELECT * FROM email_accounts WHERE id = ?').get(id) ?? null;

/** Adds a mailbox, or, for one that is there already, clears what was wrong with it. */
export function saveEmailAccount(personId: number, provider: MailProvider, address: string) {
  return db.prepare(`INSERT INTO email_accounts (person_id, provider, address) VALUES (?, ?, ?)
    ON CONFLICT(person_id, provider, address) DO UPDATE SET last_error = '', needs_sign_in = 0 RETURNING *`).get(personId, provider, address.trim().toLowerCase());
}

export function updateEmailAccount(id: number, fields: Partial<{ cursor: string; last_checked_at: string; last_error: string; needs_sign_in: number }>) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE email_accounts SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(fields), id);
}

/** Stops reading a mailbox. The emails already kept stay with their jobs. */
export const deleteEmailAccount = (id: number) => db.prepare('DELETE FROM email_accounts WHERE id = ?').run(id).changes > 0;

// ---- Emails ----

const SELECT = `SELECT e.*, jobs.title AS job_title, jobs.company AS job_company, jobs.status AS job_status
  FROM job_emails e LEFT JOIN jobs ON jobs.id = e.job_id`;

export const getJobEmail = (id: number) => db.prepare(`${SELECT} WHERE e.id = ?`).get(id) ?? null;

/** A job's whole history, or a person's emails; newest first. */
export function listJobEmails({ personId, jobId, review }: { personId?: number; jobId?: number; review?: string }): any[] {
  const where: string[] = [];
  const params: any[] = [];
  if (personId != null) { where.push('e.person_id = ?'); params.push(personId); }
  if (jobId != null) { where.push("e.job_id = ? AND e.review != 'dismissed'"); params.push(jobId); }
  if (review) { where.push('e.review = ?'); params.push(review); }
  return db.prepare(`${SELECT}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY e.received_at DESC, e.id DESC`).all(...params);
}

function transaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Moves the email's job on, and notes on the email what it changed. to: the person's choice of status, null to leave the job as it is. */
function applyEmail(email: { id: number; job_id: number | null; kind: EmailKind }, to?: string | null) {
  const job = email.job_id == null ? null : getJob({ id: email.job_id });
  const next = job && (to === undefined ? statusFor(email.kind, job.status) : to);
  const status = next === job?.status ? null : next;
  if (status) updateJob({ id: job.id }, { status });
  db.prepare('UPDATE job_emails SET status_before = ?, status_after = ? WHERE id = ?').run(status ? job.status : '', status || '', email.id);
}

/** Takes back what the email did to its job, unless the status has changed since. */
function undoEmail(email) {
  if (!email.status_after || email.job_id == null) return;
  if (getJob({ id: email.job_id })?.status === email.status_after) updateJob({ id: email.job_id }, { status: email.status_before });
}

const CODE_REASON = 'A code to enter on the application form.';

/** The job a code email is for, when only one application at that company can be meant: the email doesn't say. */
function jobForCode(personId: number, m: MailMessage): number | null {
  const companies = companiesNamedIn(personId, m);
  const jobs = companies.length ? db.prepare(`SELECT jobs.id, q.status AS queued FROM jobs LEFT JOIN application_queue q ON q.job_id = jobs.id
    WHERE jobs.person_id = ? AND jobs.status != 'Duplicate' AND jobs.company IN (${companies.map(() => '?').join(', ')})`).all(personId, ...companies) : [];
  const open = jobs.filter(j => ['in_progress', 'ready', 'needs_you'].includes(j.queued));
  const likely = open.length ? open : jobs;
  return likely.length === 1 ? likely[0].id : null;
}

/** Gives an email kept without its text (older versions missed it in emails with pictures) the text it has now. */
function fillText(personId: number, m: MailMessage) {
  if (!m.body) return;
  const { changes } = db.prepare("UPDATE job_emails SET body = ? WHERE person_id = ? AND message_id = ? AND body = ''").run(m.body, personId, m.messageId);
  if (changes && isCodeEmail(m)) {
    db.prepare("UPDATE job_emails SET kind = 'other', reason = ?, review = 'none' WHERE person_id = ? AND message_id = ? AND review = 'pending'").run(CODE_REASON, personId, m.messageId);
  }
}

/**
 * Keeps an email if it belongs in a job's history. Resolves to its row, or null when it was
 * passed over or is already there.
 */
export async function takeEmail(account: { id: number; person_id: number; address: string }, m: MailMessage) {
  const known = () => db.prepare('SELECT 1 FROM job_emails WHERE person_id = ? AND message_id = ?').get(account.person_id, m.messageId);
  if (known()) {
    fillText(account.person_id, m);
    return null;
  }
  const earlier = m.threadId
    ? db.prepare("SELECT job_id FROM job_emails WHERE account_id = ? AND thread_id = ? AND job_id IS NOT NULL AND review != 'dismissed' ORDER BY received_at DESC LIMIT 1").get(account.id, m.threadId)
    : null;
  let verdict: Verdict | null;
  const code = isCodeEmail(m);
  if (code) {
    verdict = { kind: 'other', job_id: jobForCode(account.person_id, m), reason: CODE_REASON, by: 'rules' };
  } else if (m.fromAddress === account.address) {
    // The person's own replies belong to the history of a conversation that is already in it.
    verdict = earlier ? { kind: 'sent', job_id: earlier.job_id, reason: '', by: 'rules' } : null;
  } else {
    const jobs = jobsForEmail(account.person_id, m);
    const same = earlier && getJob({ id: earlier.job_id });
    if (same && !jobs.some(j => j.id === same.id)) jobs.unshift(same);
    verdict = jobs.length ? await classify(m, jobs) : null;
    if (verdict && verdict.job_id == null && same) verdict.job_id = same.id;
    const only = verdict?.job_id == null && verdict?.unnamed ? onlyApplied(jobsNamedIn(account.person_id, m)) : null;
    if (verdict && only) {
      verdict.job_id = only.id;
      verdict.reason = `${verdict.reason} Matched to the only job there you've applied for.`.trim();
    }
  }
  if (!verdict) return null;
  const { kind, job_id, reason, by } = verdict;
  // A confirmation needs no one's word, unless its job is unclear or its wording says more than that.
  const sure = kind === 'received' && job_id != null && [null, 'received'].includes(kindByWording(m));
  const review = kind === 'sent' || sure || code ? 'none' : 'pending';
  return transaction(() => {
    // Classifying takes a while: another check, or a deleted job or person, may have come in between.
    if (known() || !getPerson(account.person_id)) return null;
    const jobId = job_id != null && getJob({ id: job_id }) ? job_id : null;
    if (job_id != null && jobId == null) return null;
    const { lastInsertRowid } = db.prepare(`INSERT INTO job_emails
      (person_id, account_id, job_id, message_id, thread_id, from_name, from_address, to_address, subject, received_at, link, body, kind, reason, sorted_by, review)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(account.person_id, account.id, jobId, m.messageId, m.threadId, m.fromName, m.fromAddress, m.to, m.subject, m.receivedAt, m.link, m.body, kind, reason, by, review);
    const id = Number(lastInsertRowid);
    if (sure) applyEmail({ id, job_id: jobId, kind });
    return getJobEmail(id);
  });
}

function emailOrThrow(id: number) {
  const email = getJobEmail(id);
  if (!email) throw new Error('No such email');
  if (email.kind === 'sent') throw new Error('Your own emails have nothing to verify');
  return email;
}

/**
 * The person's word on an email, with corrections if it was sorted wrong. Updates the job's status:
 * to the one given, not at all when it is null, or to the kind's own when it is left out.
 */
export function verifyEmail(id: number, { kind, job_id, status }: { kind?: string; job_id?: number; status?: string | null } = {}) {
  return transaction(() => {
    const email = emailOrThrow(id);
    const as = kind ?? email.kind;
    if (!isIncomingKind(as)) throw new Error(`kind must be one of: ${Object.keys(EMAIL_KINDS).filter(isIncomingKind).join(', ')}`);
    const jobId = job_id ?? email.job_id;
    if (jobId == null) throw new Error('Choose the job this email is about first');
    if (getJob({ id: jobId })?.person_id !== email.person_id) throw new Error('No such job for this person');
    undoEmail(email);
    db.prepare("UPDATE job_emails SET kind = ?, job_id = ?, review = 'verified', verified_at = ? WHERE id = ?").run(as, jobId, new Date().toISOString(), id);
    applyEmail({ id, job_id: jobId, kind: as }, status);
    return getJobEmail(id);
  });
}

/** Not about the job: out of its history, and what it did to the status is taken back. */
export function dismissEmail(id: number) {
  return transaction(() => {
    undoEmail(emailOrThrow(id));
    db.prepare("UPDATE job_emails SET review = 'dismissed', verified_at = '', status_before = '', status_after = '' WHERE id = ?").run(id);
    return getJobEmail(id);
  });
}

/** Puts a dismissed email back, to be verified. */
export function restoreEmail(id: number) {
  db.prepare("UPDATE job_emails SET review = 'pending' WHERE id = ? AND review = 'dismissed'").run(id);
  return emailOrThrow(id);
}
