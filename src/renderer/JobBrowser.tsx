import CompanyMark from './CompanyMark';
import React, { useEffect, useRef, useState } from 'react';
import JobTable, {
  AppliedDetails, DOC_KINDS, DocLinks, LimitTag, NoteInput, RECRUITER_HINT, ReadOnlyNote, RecruiterTag, ReferredBy, selectHint,
  StatusPicker, UploadDocButton,
} from './JobTable';
import JobSummary from './JobSummary';
import PassReasons from './PassReasons';
import { reasonText } from './reasons';
import {
  APPLIED_STATUSES, DECIDING_STATUSES, LEVELS, READY_BADGE_STATUSES, STALE_APPLIED_DAYS, STATUS_COLORS, addedTitle, docKindsOf, docsReady,
  formatSalaryRange, formatShortDate, formatWhen, isRecentlyAdded, jobHref,
} from './constants';
import { GENERATE_HINT, GENERATE_LABEL, GENERATE_PLACEHOLDER, generateWhat } from './GenerateForm';
import { checkAvailability, fetchApplicationPrompt, fetchJobInterviews } from './api';
import { desktop } from './desktop';
import { ApplyTag } from './BulkApply';
import { applyTag, canSelect, limitWarning } from './bulk';
import { EmailTag, JobEmails } from './JobEmails';
import Icon from './Icon';
import ConfirmButton from './InlineConfirm';


const sortFields = {
  date_found: 'Found', id: 'Job #', title: 'Title', company: 'Company',
  category: 'Category', level: 'Level', salary: 'Salary', status: 'Status',
};

// The special-instructions box and Generate button sit inline here (the
// table view's ✨ asks in GenerateForm instead). The buttons stay
// outside the form, linked by its id, so Upload can't submit it.
function Documents({ job, actions }: any) {
  const [instructions, setInstructions] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const kinds = docKindsOf(job);
  const missing = DOC_KINDS.filter(kind => !kinds.includes(kind));
  // `submitting` covers the gap before generatingIds is set (the resume
  // re-sync can wait on a browser permission prompt), so a second click
  // can't start a second generation.
  const busy = submitting || actions.generatingIds.has(job.id);
  const formId = 'generate-' + job.id;
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setSubmitting(true);
    try {
      await actions.onGenerateNow(job, instructions.trim());
    } finally {
      setSubmitting(false);
    }
  };
  return <section className="detail-section">
    <h3>Application documents</h3>
    <DocLinks job={job} onUpload={actions.onUploadDocument} onDelete={actions.onDeleteDocuments} />
    <p>{kinds.length ? 'Select a document to download, replace or delete it.' : 'No resume or cover letter attached.'}</p>
    {!busy && actions.docsWaiting?.has(job.id) && <p>These are next in line to be written. To add instructions, write them below and press the button before they start.</p>}
    {missing.length > 0 && <form className="generate-inline" id={formId} onSubmit={handleSubmit}>
      <h4>Generate {generateWhat(missing)}</h4>
      <label>
        {GENERATE_LABEL}
        <textarea value={instructions} onChange={e => setInstructions(e.target.value)}
          placeholder={GENERATE_PLACEHOLDER} rows={5} disabled={busy} />
      </label>
      <span className="settings-hint">{GENERATE_HINT}</span>
    </form>}
    <div className="document-actions">
      <button type="submit" form={formId} className="primary-btn" disabled={busy || !missing.length || Boolean(limitWarning(job))} title={limitWarning(job) || undefined}>
        {busy ? 'Generating…' : !missing.length ? 'Documents ready' : missing.length === 2
          ? 'Generate documents' : missing[0] === 'resume' ? 'Generate resume' : 'Generate cover letter'}
      </button>
      <UploadDocButton label="Upload document" job={job} docKinds={kinds} disabled={busy} onUpload={actions.onUploadDocument} />
    </div>
  </section>;
}

function Interviews({ job, onOpen }: any) {
  const [items, setItems] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    fetchJobInterviews(job.id).then(data => {
      if (current) setItems(data.interviews);
    }).catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [job.id]);
  return <section className="detail-section">
    {error && <p role="alert">{error}</p>}
    {!items && !error && <p>Loading interviews…</p>}
    {items?.length === 0 && <p>No interviews recorded.</p>}
    {items?.map(item => <p key={item.id}><b>{item.type}</b> · {formatWhen(item.scheduled_at) || 'Unscheduled'}</p>)}
    <button className="primary-btn" onClick={() => onOpen(job)}>Manage interviews</button>
  </section>;
}

const fileName = (p: string) => p.split(/[\\/]/).pop();

// The Apply tab: Claude in Chrome fills in the application from the person's standard answers.
// The prompt is self-contained (the side panel may not reach JobTracker's local MCP server), so one
// button copies it and opens the application page; the person opens Claude in Chrome and pastes.
// Fetching the prompt creates the answers file from its template if it doesn't exist yet.
// Once the page has been opened (`opened`, kept by Detail so a visit to another tab doesn't lose
// it), the tab asks whether the application was submitted; Yes sets the job to Applied, which
// pins it and moves Detail to the Overview tab's application questions and their Done button.
function Apply({ job, opened, onOpened, onUpdate }: any) {
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [marking, setMarking] = useState(false);
  const [checking, setChecking] = useState(false);
  const web = /^https?:\/\//i.test(jobHref(job.url) || '');
  const recruiter = Boolean(job.via_recruiter);
  const limited = !opened && limitWarning(job); // once opened, it may have been submitted
  useEffect(() => {
    if (!web || recruiter || limited) return undefined;
    let current = true;
    fetchApplicationPrompt(job.id).then(data => { if (current) setInfo(data); })
      .catch(err => { if (current) setError(err.message); });
    return () => { current = false; };
  }, [job.id, job.url, job.doc_kinds, recruiter, limited]);
  if (recruiter) return <section className="detail-section"><p>{RECRUITER_HINT}. To apply here anyway, clear <b>Working with a recruiter</b> on the Overview tab.</p></section>;
  if (limited) return <section className="detail-section"><p>{limited}. You can apply here once one of them closes.</p></section>;
  if (!web) return <section className="detail-section"><p>This job has no web address to apply at.</p></section>;
  const start = async () => {
    setError('');
    setDone('');
    setChecking(true);
    try {
      const { status, note } = await checkAvailability(job.id);
      if (status === 'closed') {
        setError(`This job is no longer available: ${note} If it is still open, set its status back to Interested and try again.`);
        return;
      }
      // Fetched again so edits to the answers file since the tab opened are included.
      const fresh = await fetchApplicationPrompt(job.id);
      setInfo(fresh);
      if (desktop) await desktop.call('copyText', { text: fresh.prompt });
      else await navigator.clipboard.writeText(fresh.prompt);
      if (desktop) await desktop.call('openWeb', { url: fresh.url });
      else window.open(fresh.url, '_blank', 'noopener');
      setDone('Prompt copied. The application page is opening in your default browser.');
      onOpened();
    } catch (err) {
      setError(err.message);
    } finally {
      setChecking(false);
    }
  };
  const asking = opened && !APPLIED_STATUSES.includes(job.status);
  const markApplied = async () => {
    setMarking(true);
    const saved = await onUpdate(job.id, { status: 'Applied' });
    if (!saved) setMarking(false);
  };
  const show = (p) => desktop?.call('showItemInFolder', { path: p });
  return <section className="detail-section apply-tab">
    <h3>Fill in the application with Claude in Chrome</h3>
    <ol className="apply-steps">
      <li><b>Copy prompt &amp; open application</b> below copies the instructions to your clipboard and opens the application page in your default browser.
        Claude in Chrome only works in Google Chrome, so if your default browser is something else, copy the address into Chrome.</li>
      <li>Sign in or create an account on the employer's site yourself if it asks. Claude won't type passwords.</li>
      <li>Open Claude in Chrome: click the Claude icon in Chrome's toolbar (or the puzzle-piece Extensions menu) to open its side panel.</li>
      <li>Paste the prompt into the side panel (Ctrl+V) and send it.</li>
      <li>Claude fills one page at a time from your standard answers and stops after each page. Check its work, answer anything it left blank, then tell it to continue. You click the final Submit.</li>
      <li>At the end Claude lists any new questions and your answers. Add them to your answers file so it knows them next time.</li>
      <li>Come back here and press <b>Yes, I submitted it</b>. The job is set to Applied and you're asked about the application. Press <b>Done</b> to finish.</li>
    </ol>
    {info && <div className="apply-files">
      <h4>Files</h4>
      <ul>
        <li>Answers: <button type="button" className="link-btn" title={info.answers_path} onClick={() => desktop?.call('openPath', { path: info.answers_path })}>{fileName(info.answers_path)}</button></li>
        {info.resume && <li>{info.resume_tailored ? 'Tailored resume' : 'Standard resume'}: <button type="button" className="link-btn" title={info.resume} onClick={() => show(info.resume)}>{fileName(info.resume)}</button></li>}
        {info.cover_letter && <li>Cover letter: <button type="button" className="link-btn" title={info.cover_letter} onClick={() => show(info.cover_letter)}>{fileName(info.cover_letter)}</button></li>}
      </ul>
      <span className="settings-hint">If Claude can't attach a file, drag it from the folder onto the form yourself.
        {!info.resume_tailored && ' Generate a tailored resume on the Documents tab first if you want one.'}</span>
    </div>}
    {error && <p role="alert" className="settings-warn">{error}</p>}
    <div className="document-actions">
      <button type="button" className={asking ? 'clear-btn' : 'primary-btn'} onClick={start} disabled={!info || checking}>
        <Icon name="link" />{checking ? 'Checking the job is still open…' : opened ? 'Copy prompt & open again' : 'Copy prompt & open application'}
      </button>
    </div>
    {done && <p role="status">✓ {done}</p>}
    {asking && <div className="apply-complete" role="group" aria-labelledby={'apply-complete-' + job.id}>
      <h4 id={'apply-complete-' + job.id}>Did you submit the application?</h4>
      <p>Once you've clicked the employer's final Submit, mark it here. The job is set to Applied and you're asked about the application.
        Not finished yet? Come back to this tab when you are.</p>
      <button type="button" className="primary-btn" onClick={markApplied} disabled={marking}>
        {marking ? 'Marking Applied…' : 'Yes, I submitted it'}
      </button>
    </div>}
    {opened && !asking && <p role="status">This job is marked {job.status}.</p>}
    {info && <details className="apply-prompt"><summary>See the prompt</summary><pre>{info.prompt}</pre></details>}
  </section>;
}

function Overview({ job, actions }: any) {
  const { isAdmin, onUpdate, onPromptDone, promptIds, companyReferrals } = actions;
  const days = Math.floor((Date.now() - Date.parse(job.status_changed_at)) / 86400000);
  const applied = APPLIED_STATUSES.includes(job.status) || job.proposed_salary != null || job.application_notes;
  const askingDetails = promptIds.has(job.id) && job.status === 'Applied';
  return <>
    {job.status === 'Applied' && days >= STALE_APPLIED_DAYS &&
      <button className="stale-applied" onClick={() => onUpdate(job.id, { status: 'No Response' })}>
        No reply in {days} days · Mark No Response
      </button>}
    <div className="overview-line">
      <Icon name="user" />
      <div><h3>Referred by</h3>
        <ReferredBy job={job} referrals={companyReferrals.get(job.company) || []} onUpdate={onUpdate} />
      </div>
    </div>
    <div className="overview-line">
      <Icon name="Contacts" />
      <div><h3>Recruiter</h3>
        <label className="recruiter-check">
          <input type="checkbox" checked={Boolean(job.via_recruiter)} onChange={e => onUpdate(job.id, { via_recruiter: e.target.checked })} />
          Working with a recruiter, so I shouldn't apply myself
        </label>
      </div>
    </div>
    {applied && <div className={'overview-line' + (askingDetails ? ' applied-ask' : '')}>
      <Icon name="note" />
      <div><h3>Application details</h3>
        {askingDetails && <p className="applied-callout" role="status">
          ✓ Marked Applied. Answer what the application asked, then press <b>Done</b> to finish recording it.
        </p>}
        <AppliedDetails job={job} prompt={askingDetails} onUpdate={onUpdate} onDone={onPromptDone} />
      </div>
    </div>}
    {job.availability_note && <div className="overview-line"><Icon name="link" />
      <div><h3>{job.status === 'No Longer Available' ? 'No longer available' : "Couldn't confirm it's still open"}</h3><p>{job.availability_note}</p></div>
    </div>}
    {job.fit && <div className="overview-line"><Icon name="star" /><div><h3>Fit</h3><p>{job.fit}</p></div></div>}
    {(job.summary || job.expectations) && <div className="overview-line"><Icon name="Jobs" /><div className="job-summary"><h3>Summary</h3><JobSummary job={job} /></div></div>}
    {['note', 'user_note'].map(field => {
      const adminNote = field === 'note';
      const label = adminNote ? (isAdmin ? 'Notes' : 'Admin notes') : (isAdmin ? 'Candidate notes' : 'My notes');
      return <section className="detail-section" key={field}>
        <h3><Icon name={adminNote ? 'note' : 'user'} />{label}
          {(!adminNote || isAdmin) && <button className="icon-btn" aria-label={'Edit ' + label}
            onClick={e => e.currentTarget.closest('section')?.querySelector('textarea')?.focus()}><Icon name="edit" size={18} /></button>}
        </h3>
        {adminNote && !isAdmin ? <ReadOnlyNote text={job.note} /> :
          <NoteInput job={job} field={field} placeholder={adminNote ? 'Add a note…' : 'Add a candidate note…'} onUpdate={onUpdate} />}
      </section>;
    })}
  </>;
}

// The ⋯ menu's "Job #123" row: copies the number. It used to be inert text (see 0089).
function JobIdCopy({ id }: { id: number }) {
  const [label, setLabel] = useState('');
  const timer = useRef<any>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (text) => {
    setLabel(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLabel(''), 1500);
  };
  const copy = () => {
    let pending: Promise<void>;
    try { pending = navigator.clipboard.writeText(String(id)); } catch (err) { pending = Promise.reject(err); }
    pending.then(() => show(`Copied #${id}`), () => show("Couldn't copy"));
  };
  return (
    <button type="button" className="job-menu-id" title="Copy job number" onClick={copy}>
      <Icon name="copy" size={16} />{label || `Job #${id}`}
    </button>
  );
}

function Detail({ job, actions }: any) {
  const [tab, setTab] = useState('Overview');
  const [menuToggles, setMenuToggles] = useState(0); // closing the ⋯ menu drops Delete's question
  const [applyOpened, setApplyOpened] = useState(false); // the Apply tab has opened the application page
  const { isAdmin, onUpdate, onDelete, onEdit, onFavorite, favoriteCompanies, flaggedCompanies } = actions;
  const favorite = favoriteCompanies.has(job.company);
  const salary = formatSalaryRange(job) || job.salary || 'Not listed';
  const posting = job.url && jobHref(job.url);
  const prompt = actions.promptIds.has(job.id);
  const summarizing = actions.summarizingIds.has(job.id);
  const notStated = job.summary ? 'Not stated' : '—'; // the posting was read, or not yet
  useEffect(() => { if (prompt) setTab('Overview'); }, [prompt, job.status]);
  const applyRow = actions.applyRows.get(job.id);
  // The thumbs. The questions are open after Not interested, or once the drop-down says so (prompt).
  const [asking, setAsking] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const passed = job.status === 'Not Interested';
  const askWhy = asking || (prompt && passed);
  const scroll = useRef<any>(null);
  useEffect(() => { if (askWhy && scroll.current) scroll.current.scrollTop = 0; }, [askWhy]);
  // Going to another job without answering keeps the status, with no reason.
  const unanswered = useRef<any>(null);
  unanswered.current = prompt && passed ? () => actions.onPromptDone(job.id) : null;
  useEffect(() => () => unanswered.current?.(), []);
  const like = async () => {
    if (job.status === 'Interested') return setAsking(false);
    setDeciding(true);
    const wasNew = job.status === 'new';
    const saved = await actions.onDecide(job, { status: 'Interested', rejection_reason: '', missing_skills: '' });
    setDeciding(false);
    if (!saved) return;
    setAsking(false);
    if (wasNew) setTab('Documents');
  };
  // New → Interested opens the Documents tab once the change saves: its
  // documents are being written (App's autoDocs).
  const onStatusUpdate = (id, fields) => {
    const toDocuments = job.status === 'new' && fields.status === 'Interested';
    const saved = onUpdate(id, fields);
    if (toDocuments) saved.then(result => { if (result) setTab('Documents'); });
    return saved;
  };

  return <article className="job-detail" aria-label="Job details">
    {/* Stays put while the rest of the job scrolls under it. */}
    <div className="detail-pinned">
      <button className="list-back clear-btn" onClick={actions.onBack}><Icon name="back" />Back to jobs</button>
      <div className="detail-head">
        <div className="company-heading">
          <CompanyMark name={job.company} logo={actions.logos.get(job.company)} />
          <button title="Open company" onClick={() => actions.onOpenCompany(job.company)}>{job.company}</button>
          {posting && <a className="icon-btn" href={posting} target="_blank" rel="noopener noreferrer" title="Open job posting"><Icon name="link" /></a>}
          <button className="icon-btn favorite" title="Favorite company" aria-pressed={favorite} onClick={() => onFavorite(job.company)}><Icon name="star" /></button>
        </div>
        <div className="job-actions">
          {DECIDING_STATUSES.includes(job.status) && <div className="decide" role="group" aria-label="Are you interested in this job?">
            <button type="button" className="like" aria-pressed={job.status === 'Interested' && !askWhy} disabled={deciding} onClick={like}><Icon name="thumb-up" />Interested</button>
            <button type="button" className="pass" aria-pressed={passed || askWhy} disabled={deciding} onClick={() => setAsking(true)}><Icon name="thumb-down" />Not interested</button>
          </div>}
          {isAdmin && <button className="icon-btn" title="Edit job" onClick={() => onEdit(job)}><Icon name="edit" /></button>}
          <details onToggle={() => setMenuToggles(n => n + 1)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
            onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}>
            <summary className="icon-btn" aria-label="More job actions"><Icon name="more" /></summary>
            <div className="job-menu">
              <JobIdCopy key={job.id} id={job.id} />
              {posting && <a href={posting} target="_blank" rel="noopener noreferrer">Open posting</a>}
              {isAdmin && <ConfirmButton key={job.id + '-' + menuToggles} ask="Delete this job?" yes="Delete" onConfirm={() => onDelete(job.id)}>Delete job</ConfirmButton>}
            </div>
          </details>
        </div>
      </div>
      {flaggedCompanies.has(job.company) && <p className="ni-notice">Company marked Not Interested</p>}
      <h2>{posting ? <a href={posting} target="_blank" rel="noopener noreferrer">{job.title}</a> : job.title}</h2>
      <div className="detail-number"><span title="Job number, for referring to this job when talking to Claude">#{job.id}</span>
        <label>Status <StatusPicker job={job} onUpdate={onStatusUpdate} onStatusFocus={id => { actions.onSelect(id); actions.onStatusFocus(id); }} onStatusBlur={actions.onStatusBlur} /></label>
      </div>
      {job.emails_to_verify > 0 && <p className="apply-line"><EmailTag job={job} /> <button type="button" className="link-btn" onClick={() => setTab('Emails')}>Read and verify it</button></p>}
      {applyTag(applyRow) && <p className="apply-line"><ApplyTag row={applyRow} /> {applyTag(applyRow)?.title}</p>}
      {job.via_recruiter ? <p className="apply-line"><RecruiterTag job={job} /> {RECRUITER_HINT}.</p> : null}
      {limitWarning(job) && <p className="ni-notice" role="status">⚠ {limitWarning(job)}. JobTracker won't write documents or apply until one closes. <button type="button" className="link-btn" onClick={() => actions.onOpenCompany(job.company)}>Change the limit</button></p>}
    </div>
    <div className="detail-scroll" ref={scroll}>
      {askWhy ? <PassReasons job={job} actions={actions} focus={asking} onClose={() => setAsking(false)}
        onCancel={() => { setAsking(false); if (prompt && passed) actions.onCancelReasons(job); }} /> : <>
      {passed && <section className="why-passed">
        <h3>Why you passed</h3>
        <p>{reasonText(job) || 'No reason given'}</p>
        <button type="button" className="link-btn" onClick={() => setAsking(true)}>Change the reasons</button>
      </section>}
      <dl className="facts">
        <div><Icon name="Jobs" /><dt>Salary</dt><dd title={job.salary}>{salary}{job.salary_confidence === 'flag' && <small> (estimated)</small>}</dd></div>
        <div><Icon name="layers" /><dt>Level</dt><dd>
          {isAdmin ? <select aria-label="Level" value={job.level || ''} onChange={e => onUpdate(job.id, { level: e.target.value })}>
            {!LEVELS.includes(job.level) && <option value={job.level || ''}>{job.level || '—'}</option>}
            {LEVELS.map(level => <option key={level}>{level}</option>)}
          </select> : job.level || '—'}
        </dd></div>
        <div><Icon name="Companies" /><dt>Workplace</dt><dd>{job.work_mode || notStated}</dd></div>
        <div><Icon name="Applied" /><dt>Travel</dt><dd>{job.travel || notStated}</dd></div>
        <div><Icon name="tag" /><dt>Category</dt><dd>{job.category || '—'}</dd></div>
        <div><Icon name="Interviewing" /><dt>Found</dt><dd title={job.date_found}>{formatWhen(job.date_found) || job.date_found}</dd></div>
      </dl>
      {posting && <div className="posting-actions"><a className="posting-cta" href={posting} target="_blank" rel="noopener noreferrer"
        title={job.via_recruiter ? 'Open the original job posting to read the full description' : 'Open the original job posting to read the full description or apply'}>
        <Icon name="link" />{job.via_recruiter ? 'View job posting ↗' : 'View job posting & apply ↗'}</a>
        <button type="button" className="clear-btn" disabled={summarizing || !actions.canSummarize} onClick={() => actions.onSummarize(job)}
          title={actions.canSummarize ? 'Claude reads the posting and fills in the summary, expectations, workplace, travel and skills' : 'Turn on an AI provider in Settings → AI first'}>
          {summarizing ? '⏳ Reading the posting…' : job.summary ? '✨ Summarize again' : '✨ Summarize'}
        </button>
      </div>}
      <div className="detail-tabs">
        {['Overview', 'Documents', 'Interviews', 'Emails', 'Apply'].map(name => <button key={name} aria-pressed={name === tab} onClick={() => setTab(name)}>
          {name}{name === 'Documents' && (actions.generatingIds.has(job.id) ? ' …' : job.doc_kinds ? ' •' : '')}
          {name === 'Interviews' && job.interview_count > 0 ? ' (' + job.interview_count + ')' : ''}
          {name === 'Emails' && job.email_count > 0 ? ' (' + job.email_count + ')' : ''}
        </button>)}
      </div>
      {tab === 'Overview' && <Overview job={job} actions={actions} />}
      {tab === 'Documents' && <Documents job={job} actions={actions} />}
      {tab === 'Interviews' && <Interviews job={job} onOpen={actions.onOpenInterviews} />}
      {tab === 'Emails' && <JobEmails job={job} jobs={actions.allJobs} personId={actions.personId} onOpenSettings={actions.onOpenSettings} />}
      {tab === 'Apply' && <Apply job={job} opened={applyOpened} onOpened={() => setApplyOpened(true)} onUpdate={onUpdate} />}
      </>}
    </div>
  </article>;
}

export default function JobBrowser(props) {
  const { jobs, sort, onSort, selectedId, detailOpen, onSelect, filters, total, digest, loading, selectedIds, onToggleSelect, onSelectShown, bulk } = props;
  const selectable = jobs.filter(canSelect);
  const allShown = selectable.length > 0 && selectable.every(job => selectedIds.has(job.id));
  const [table, setTable] = useState(false);
  const current = jobs.find(job => job.id === selectedId) || jobs[0];
  // Read once per render; the 30s auto-refresh re-renders, so a "Just added"
  // badge clears within ~30s of its job turning 24 hours old.
  const now = Date.now();
  const list = useRef<any>(null);
  useEffect(() => {
    const selected = list.current?.querySelector('[aria-current=true]');
    selected?.scrollIntoView({ block: 'nearest' });
  }, [current?.id, table, sort, detailOpen]);
  const toolbar = <div className="jobs-toolbar">
    <div className="jobs-heading">
      <h1>Jobs</h1>
      <button className="add-job-btn" onClick={props.onAdd}><Icon name="plus" />Add job</button>
    </div>
    {filters}
    {bulk}
    <div className="results-bar">
      <input type="checkbox" checked={allShown} disabled={!selectable.length} onChange={() => onSelectShown(!allShown)}
        aria-label="Select all shown jobs" title={allShown ? 'Unselect all shown jobs' : 'Select all shown jobs'} />
      <span>{loading ? 'Loading…' : 'Showing ' + jobs.length + ' of ' + total}</span>
      <button className="icon-btn" title={table ? 'Split view' : 'Table view'} onClick={() => setTable(!table)}>
        <Icon name={table ? 'layers' : 'table'} size={18} />
      </button>
      <div className="job-sort">
        <button title="Reverse sort order" onClick={() => onSort(sort.key)}>{sort.dir === 'asc' ? '↑' : '↓'}</button>
        <select value={sort.key} aria-label="Sort jobs by" onChange={e => onSort(e.target.value)}>
          {Object.entries(sortFields).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
    </div>
  </div>;

  if (table) return <div className="table-view">{toolbar}{digest}<JobTable {...props} /></div>;
  return <div className={'split' + (detailOpen && current ? ' show-detail' : '')}>
    <div className="job-list">
      {toolbar}
      <div className="results" ref={list} aria-label="Jobs">
        {!loading && !current && <p>{total ? 'No jobs match these filters.' : 'Add a job to get started.'}</p>}
        {!loading && !total && props.onFinishSetup && <p><button className="clear-btn" onClick={props.onFinishSetup}>Finish setting up</button></p>}
        {jobs.map(job => {
          const salary = formatSalaryRange(job) || job.salary;
          return <div key={job.id} className="job-row">
            <label className="job-check" title={selectHint(job)}><input type="checkbox" checked={selectedIds.has(job.id) && canSelect(job)} disabled={!canSelect(job)} onChange={() => onToggleSelect(job.id)}
              aria-label={`Select ${job.title} at ${job.company}`} /></label>
            <button className="job-item" aria-current={job.id === current.id}
            title={'#' + job.id + ' · ' + job.title + ' · ' + job.company} onClick={() => onSelect(job.id)}>
            <CompanyMark name={job.company} logo={props.logos.get(job.company)} />
            <span className="job-copy"><strong>{job.title}</strong>
              <span>#{job.id} · {props.favoriteCompanies.has(job.company) && '★ '}{job.company}{salary && ' · ' + salary}</span>
              {job.referred_by && <span className="job-referral" title={'Referred by ' + job.referred_by}>↪ Referred by {job.referred_by}</span>}
            </span>
            <span className="job-side">
              <span className="job-stage"><i style={{ background: STATUS_COLORS[job.status] }} />{job.status === 'new' ? 'New' : job.status}</span>
              {job.date_found && <time className="job-found" dateTime={job.date_found} title={'Found ' + job.date_found}>{formatShortDate(job.date_found)}</time>}
              {isRecentlyAdded(job, now) && <span className="just-added" title={addedTitle(job)}>Just added</span>}
              <EmailTag job={job} />
              <RecruiterTag job={job} />
              <LimitTag job={job} />
              <ApplyTag row={props.applyRows.get(job.id)} />
              {!applyTag(props.applyRows.get(job.id)) && docsReady(job) && canSelect(job) && READY_BADGE_STATUSES.includes(job.status) && !props.generatingIds.has(job.id) &&
                <span className="docs-ready" title="Resume and cover letter ready — time to apply">✓ Docs ready</span>}
            </span>
          </button></div>;
        })}
      </div>
      {digest}
    </div>
    {current && <Detail key={current.id} job={current} actions={props} />}
  </div>;
}
