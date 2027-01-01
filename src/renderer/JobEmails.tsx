import { useCallback, useEffect, useRef, useState } from 'react';
import { checkEmail, dismissEmail, fetchEmailSettings, fetchJobEmails, fetchSuggestedJobs, restoreEmail, verifyEmail } from './api';
import { STATUS_COLORS, statusName } from './constants';
import StatusOptions from './StatusOptions';
import { desktop, onDbChanged } from './desktop';
import { isCodeEmail, securityCode } from '../shared/code-email.js';
import { EMAIL_KINDS, INCOMING_KINDS, asksStatus, statusFor, type EmailKind } from '../shared/email-kinds';
import { searchJobs } from '../shared/job-search';

// Employers' emails about jobs: a job's Emails tab, the Emails page, and the tag in the job lists.

const colorOf = (kind) => STATUS_COLORS[EMAIL_KINDS[kind]?.status ?? ''] ?? 'var(--text-muted)';

/** What the employer last said, on a job in the lists. */
export function EmailTag({ job }: any) {
  if (!job.email_kind) return null;
  const { label } = EMAIL_KINDS[job.email_kind as EmailKind];
  const pending = job.emails_to_verify > 0;
  const latestPending = job.email_review === 'pending';
  return <span className="email-tag" style={{ color: colorOf(job.email_kind) }}
    title={latestPending ? `An email says: ${label}. Verify it on the job's Emails tab.`
      : `Latest from the employer: ${label}${pending ? ". An earlier email needs verifying on the job's Emails tab." : ''}`}>
    ✉ {label}{pending && ' · verify'}
  </span>;
}

const when = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/** Asked in the card before a next step is verified: does the job stay where it is, or move, and where to? */
function StatusChoice({ from, suggested, busy, onChoose, onBack }: any) {
  const [to, setTo] = useState(suggested);
  return <div className="email-status" role="group" aria-label="Where should this job go?"
    onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onBack(); } }}>
    <p><strong>Where should this job go?</strong> It is {statusName(from)} now. A pre-screen may not be a reason to move it.</p>
    <div className="email-choose">
      <label>Move it to<select value={to} disabled={busy} onChange={e => setTo(e.target.value)}>
        <StatusOptions except={from} />
      </select></label>
    </div>
    <div className="settings-actions-inline">
      <button type="button" className="primary-btn" autoFocus disabled={busy} onClick={() => onChoose(null)}>Keep at {statusName(from)}</button>
      <button type="button" className="primary-btn" disabled={busy} onClick={() => onChoose(to)}>Move to {statusName(to)}</button>
      <button type="button" className="clear-btn" disabled={busy} onClick={onBack}>Back</button>
    </div>
  </div>;
}

const MAX_FOUND = 8;

/** Says which job an email is about: the likely ones to press, and a search through all of them. */
function JobPicker({ emailId, jobs, job, onPick, onAssume }: any) {
  const [suggested, setSuggested] = useState<number[] | null>(null);
  const [assumed, setAssumed] = useState<{ id: number; why: 'title' | 'applied' } | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  const picking = !job || open;
  useEffect(() => {
    let gone = false;
    // Without suggestions there is still the search.
    fetchSuggestedJobs(emailId).then(s => {
      if (gone) return;
      setSuggested(s.jobs);
      setAssumed(s.assumed);
      if (s.assumed) onAssume(s.assumed.id);
    }).catch(() => { if (!gone) setSuggested([]); });
    return () => { gone = true; };
  }, [emailId]);
  // The button just pressed is gone: keep the keyboard in the picker.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (picking ? search : change).current?.focus();
  }, [picking]);
  const pick = (id) => { moveFocus.current = true; setOpen(false); setQuery(''); onPick(id); };

  if (!picking) return <div className="job-pick" role="group" aria-label="About">
    <span className="job-pick-label">About</span>
    <div className="job-pick-chosen"><span><b>{job.company}</b>: {job.title} (#{job.id})</span>
      <button ref={change} type="button" className="link-btn" onClick={() => { moveFocus.current = true; setOpen(true); }}>Change</button></div>
    {assumed?.id === job.id && <span className="hint">{assumed!.why === 'title' ? 'Chosen because the email has its title.' : "Chosen because it's the only job there you've applied for."}</span>}
  </div>;

  const searching = Boolean(query.trim());
  const found = searching ? searchJobs<any>(jobs, query) : (suggested ?? []).map(id => jobs.find(j => j.id === id)).filter(Boolean);
  const shown = found.slice(0, MAX_FOUND);
  const hint = searching
    ? !found.length ? 'No job matches.' : found.length > shown.length ? `Showing ${shown.length} of ${found.length}. Type more to narrow it down.` : `${found.length} found`
    : suggested == null ? 'Looking for likely jobs…' : found.length ? 'Likely jobs, from the company in this email:' : 'No tracked company found in this email. Search for the job.';
  return <div className="job-pick" role="group" aria-label="About">
    <label>About<input ref={search} type="search" value={query} placeholder="Search by company or job title" onChange={e => setQuery(e.target.value)} /></label>
    <span className="hint" role="status">{hint}</span>
    {shown.length > 0 && <ul>{shown.map(j => <li key={j.id}>
      <button type="button" aria-pressed={j.id === job?.id} onClick={() => pick(j.id)}>
        <span><b>{j.company}</b>: {j.title}</span><small>#{j.id} · {statusName(j.status)}</small>
      </button></li>)}</ul>}
  </div>;
}

/** How long a code email stays on "To verify": the codes don't last longer. */
const CODE_MINUTES = 30;
const freshCode = (email) => isCodeEmail(email) && Date.now() - Date.parse(email.received_at) < CODE_MINUTES * 60_000;

/** The code an application form emailed, to copy without opening the mailbox. */
function SecurityCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(code).then(() => setCopied(true), () => {});
  return <p className="email-code"><code>{code}</code>
    <button type="button" className="clear-btn" onClick={copy}>{copied ? '✓ Copied' : 'Copy code'}</button></p>;
}

/** One email. jobs: the person's jobs, to say which one it is about. */
function Email({ email, jobs, showJob, onOpenJob }: any) {
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState(email.kind);
  const [jobId, setJobId] = useState(email.job_id ?? '');
  const [placing, setPlacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { setKind(email.kind); setJobId(email.job_id ?? ''); setEditing(false); setPlacing(false); }, [email.kind, email.job_id, email.review, email.verified_at]);

  const pending = email.review === 'pending';
  const code = isCodeEmail(email) ? securityCode(email) : null;
  const dismissed = email.review === 'dismissed';
  const choosing = editing || (pending && email.job_id == null);
  const job = jobs.find(j => j.id === Number(jobId));
  // What the status will be: an earlier wrong change by this email is taken back first.
  const from = job && email.job_id === job.id && email.status_after === job.status ? email.status_before : job?.status;
  const status = job && statusFor(kind, from);
  const asks = Boolean(status) && asksStatus(kind);
  const asking = placing && asks;
  // to: the status chosen; left out, the email's kind decides.
  const verify = (to?: string | null) => run(() => verifyEmail(email.id, { kind, job_id: Number(jobId), status: to }));
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  return <article className={`email-card${pending ? ' pending' : ''}`} aria-label={email.subject}>
    <header>
      <span className="email-tag" style={{ color: colorOf(email.kind) }}>{code ? 'Security code' : EMAIL_KINDS[email.kind as EmailKind].label}</span>
      <span className="email-review">{pending ? 'Needs verifying' : dismissed ? 'Not about a job' : email.review === 'verified' ? `✓ Verified ${when(email.verified_at)}` : ''}</span>
      <time dateTime={email.received_at}>{when(email.received_at)}</time>
    </header>
    <h4>{email.subject || '(no subject)'}</h4>
    <p className="email-from">{email.kind === 'sent' ? `To ${email.to_address}` : `From ${email.from_name ? `${email.from_name} <${email.from_address}>` : email.from_address}`}</p>
    {showJob && email.job_id != null && <p className="email-from">
      <button type="button" className="link-btn" onClick={() => onOpenJob(email.job_id)}>{email.job_title} at {email.job_company}</button> · {email.job_status}</p>}
    {email.reason && <p>{email.reason}</p>}
    {code && <SecurityCode code={code} />}
    {email.status_after && <p className="settings-hint">Changed the job from {statusName(email.status_before)} to {statusName(email.status_after)}.</p>}
    <details><summary>Read the email</summary><div className="email-body">{email.body || '(no text)'}</div></details>
    {choosing && !asking && <div className="email-choose">
      <label>It says<select value={kind} onChange={e => setKind(e.target.value)}>
        {INCOMING_KINDS.map(k => <option key={k} value={k}>{EMAIL_KINDS[k].label}</option>)}
      </select></label>
      <JobPicker emailId={email.id} jobs={jobs} job={job} onPick={setJobId}
        onAssume={id => setJobId(now => (now === '' ? id : now))} />
    </div>}
    {(pending || editing) && !asking && <p className="settings-hint">{!job ? 'Choose the job to go on.'
      : asks ? `The job is ${statusName(from)}. Verify asks whether it stays there or moves.`
      : status ? `Verifying sets the job to ${status}.` : `The job stays ${statusName(from)}.`}</p>}
    {error && <p role="alert" className="settings-warn">{error}</p>}
    {asking ? <StatusChoice key={`${jobId} ${from}`} from={from} suggested={status} busy={busy} onChoose={verify} onBack={() => setPlacing(false)} />
    : <div className="settings-actions-inline">
      {(pending || editing) && <button type="button" className="primary-btn" disabled={busy || !job}
        onClick={() => (asks ? setPlacing(true) : verify())}>✓ Verify</button>}
      {email.link && <a className="clear-btn" href={email.link} target="_blank" rel="noopener noreferrer">Open email ↗</a>}
      {email.kind !== 'sent' && !dismissed && !choosing && <button type="button" className="clear-btn" onClick={() => setEditing(true)}>Correct it</button>}
      {editing && <button type="button" className="clear-btn" onClick={() => { setEditing(false); setKind(email.kind); setJobId(email.job_id ?? ''); }}>Cancel</button>}
      {(pending || editing) && <button type="button" className="clear-btn" disabled={busy} onClick={() => run(() => dismissEmail(email.id))}>Not about a job</button>}
      {dismissed && <button type="button" className="clear-btn" disabled={busy} onClick={() => run(() => restoreEmail(email.id))}>Put back</button>}
    </div>}
  </article>;
}

/** On the Jobs page: emails wait to be verified. jobCount: how many of the listed jobs they are about; unlisted: how many emails are about none of those. */
export function EmailsNotice({ count, jobCount, unlisted, filtered, onReview, onFilter, onHide }: any) {
  return <div className="emails-notice" role="status">
    <span>✉ <b>{count === 1 ? '1 email needs' : `${count} emails need`} verifying.</b>{unlisted > 0 && ` ${unlisted} can't be shown in the job list: no job chosen yet, or a hidden one.`}</span>
    <button type="button" className="clear-btn" onClick={onReview}>Review emails</button>
    {jobCount > 0 && !filtered && <button type="button" className="clear-btn" onClick={onFilter}>Show {jobCount === 1 ? 'the job' : `the ${jobCount} jobs`}</button>}
    <button type="button" className="link-btn" title="Until another email comes in" onClick={onHide}>Hide</button>
  </div>;
}

function useEmails(query) {
  const [emails, setEmails] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => fetchJobEmails(query).then(e => { setEmails(e); setError(''); }).catch(err => setError(err.message)), [query]);
  useEffect(() => { load(); return onDbChanged(load); }, [load]);
  return { emails, error };
}

/** The person's monitored mailboxes; null until they are known. */
function useMailboxes(personId) {
  const [mailboxes, setMailboxes] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => fetchEmailSettings(personId).then(d => { setMailboxes(d.accounts); setError(''); }).catch(err => setError(err.message)), [personId]);
  useEffect(() => { load(); return desktop?.on('mail.changed', load); }, [load]);
  return { mailboxes, error, reload: load };
}

/** Reads the mailboxes now instead of at their next time, and says how the last check went. */
function MailCheck({ mailboxes, reload, onOpenSettings }: any) {
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  if (!mailboxes?.length) return null;
  const ready = mailboxes.filter(m => !m.needs_sign_in);
  const checking = starting || mailboxes.some(m => m.checking);
  // The one checked longest ago, so the time holds for all of them.
  const last = ready.some(m => !m.last_checked_at) ? '' : ready.map(m => m.last_checked_at).sort()[0];
  const check = async () => {
    setStarting(true);
    setError('');
    try {
      await Promise.all(ready.map(m => checkEmail(m.id)));
      await reload();
    } catch (err) { setError(err.message); } finally { setStarting(false); }
  };
  return <div className="mail-check">
    {ready.length > 0 && <>
      <button type="button" className="clear-btn" disabled={checking} onClick={check}>Check now</button>
      <span className="hint" role="status">{checking ? 'Checking for new email…' : last ? `Last checked ${when(last)}` : 'Not checked yet'}</span>
    </>}
    {error && <p role="alert" className="settings-warn">{error}</p>}
    {!checking && mailboxes.filter(m => m.needs_sign_in || m.last_error).map(m => <p key={m.id} className="settings-warn">
      ⚠ {m.address}: {m.needs_sign_in ? <>can't be checked until you <button type="button" className="link-btn" onClick={() => onOpenSettings('email')}>connect it again</button>.</> : m.last_error}</p>)}
  </div>;
}

/** The job details' Emails tab: everything the employer wrote about this job, and the replies. */
export function JobEmails({ job, jobs, personId, onOpenSettings }: any) {
  const { emails, error } = useEmails(`job=${job.id}`);
  const { mailboxes, error: mailboxError, reload } = useMailboxes(personId);
  return <section className="detail-section">
    {error && <p role="alert">{error}</p>}
    {mailboxError && <p role="alert">{mailboxError}</p>}
    <MailCheck mailboxes={mailboxes} reload={reload} onOpenSettings={onOpenSettings} />
    {!emails && !error && <p>Loading emails…</p>}
    {emails?.length === 0 && <p>No emails about this job yet.{mailboxes?.length === 0 && <> Connect a mailbox in <button type="button" className="link-btn" onClick={() => onOpenSettings('email')}>Settings → Email</button> to have them collected here.</>}</p>}
    {emails?.map(e => <Email key={e.id} email={e} jobs={jobs} />)}
  </section>;
}

/** Emails (rail → Emails): what needs verifying across all the person's jobs, and the whole history. */
export default function EmailsPage({ personId, jobs, onOpenJob, onOpenSettings }: any) {
  const [all, setAll] = useState(false);
  const { emails, error } = useEmails(`person=${personId}`);
  const { mailboxes, error: mailboxError, reload } = useMailboxes(personId);
  const pending = emails?.filter(e => e.review === 'pending') ?? [];
  const shown = all ? emails ?? [] : emails?.filter(e => e.review === 'pending' || (e.review === 'none' && freshCode(e))) ?? [];
  return <div className="companies-page emails-page">
    <div className="controls">
      <div className="detail-tabs">
        <button aria-pressed={!all} onClick={() => setAll(false)}>To verify ({pending.length})</button>
        <button aria-pressed={all} onClick={() => setAll(true)}>All emails</button>
      </div>
      <span className="hint">Mailboxes are in <button type="button" className="link-btn" onClick={() => onOpenSettings('email')}>Settings → Email</button>.</span>
    </div>
    <MailCheck mailboxes={mailboxes} reload={reload} onOpenSettings={onOpenSettings} />
    {(error || mailboxError) && <div className="error-banner">{error || mailboxError}</div>}
    {emails && !shown.length && <p>{all || !emails.length ? 'No emails from employers yet.' : 'Nothing to verify.'}</p>}
    {shown.map(e => <Email key={e.id} email={e} jobs={jobs} showJob onOpenJob={onOpenJob} />)}
  </div>;
}
