import CompanyMark from './CompanyMark';
import { CompanySearchButton } from './CompanySearch';
import React, { useEffect, useRef, useState } from 'react';
import { COMPANY_TYPES, EMPLOYEE_COUNTS, STATUS_COLORS, formatSalaryRange, jobBoardLabel, jobHref, parseJobBoards, parseNames, parseQuestions, tickerHref } from './constants';
import { researchCompany } from './api';
import { ContactAvatar } from './ContactsPage';

// One proposed field in the research preview: the researched value next to
// what is saved now, so the change is visible before it is applied.
function ProposedField({ label, proposed, current }: any) {
  const changed = Boolean(proposed) && proposed !== (current || '');
  return (
    <div className="research-field">
      <span className="research-field-label">{label}</span>
      {label === 'Logo URL' && proposed && <img width="36" height="36" alt="Proposed logo" referrerPolicy="no-referrer"
        style={{ objectFit: 'contain', background: 'white', borderRadius: 6 }} src={proposed} />}
      <span className={changed ? 'research-field-new' : ''}>{proposed || <em>not found</em>}</span>
      {changed && current && <span className="research-field-old">was: {current}</span>}
    </div>
  );
}

// The fields research proposes a value for; Apply copies the non-blank ones
// onto the company (mirrors RESEARCHED_FIELDS in src/core/research.ts).
const RESEARCHED_FIELDS = ['website', 'logo_url', 'company_type', 'employee_count', 'ticker', 'gross_revenue'];

// Merges proposed interview questions into the existing list (one per line),
// skipping duplicates case-insensitively.
function mergeQuestions(existing, proposed) {
  const seen = new Set(parseQuestions(existing).map(q => q.toLowerCase()));
  const extra = (proposed || []).filter(q => q && !seen.has(q.toLowerCase()));
  return [...parseQuestions(existing), ...extra].join('\n');
}

// The sites listing the company's openings, filtered to the company (stored
// one URL per line). Each opens in a new tab; admins can add and remove them.
// The server drops individual-posting URLs and duplicates, so an add that
// comes back without a new entry is reported rather than silently lost.
function JobBoards({ company, onSave, editable }: any) {
  const boards = parseJobBoards(company.job_boards);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<any>(null);

  useEffect(() => { setDraft(''); setError(null); }, [company.name]);

  const add = async () => {
    const url = draft.trim();
    if (!url) return;
    if (!/^https?:\/\/\S+$/i.test(url)) {
      setError('Enter a full URL starting with https://');
      return;
    }
    const updated = await onSave({ job_boards: [...boards, url].join('\n') });
    if (!updated) return; // the save failed; the app shows why
    if (parseJobBoards(updated.job_boards).length > boards.length) {
      setDraft('');
    } else {
      setError('Not added — it is already listed, or it looks like a single job posting. Add the company\'s job board or a job search filtered to the company instead.');
    }
  };

  const remove = (url) => {
    setError(null);
    onSave({ job_boards: boards.filter(b => b !== url).join('\n') });
  };

  if (!editable && boards.length === 0) return null;
  return (
    <div className="job-boards">
      <span className="job-boards-title">Job Boards</span>
      {boards.length > 0 ? (
        <ul className="job-boards-list">
          {boards.map(url => (
            <li key={url}>
              <a href={url} target="_blank" rel="noopener noreferrer" title={url}>{jobBoardLabel(url)} ↗</a>
              {editable && (
                <button className="job-board-remove" onClick={() => remove(url)} title="Remove this job board" aria-label={`Remove ${url}`}>×</button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <span className="hint">None yet — job searches and ✨ Research add the boards they find.</span>
      )}
      {editable && (
        <div className="job-board-add">
          <input
            value={draft}
            onChange={e => { setDraft(e.target.value); setError(null); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
            placeholder="https://www.linkedin.com/jobs/search-results/?keywords=Company — a board filtered to this company, not a single posting"
          />
          <button className="clear-btn" onClick={add} disabled={!draft.trim()}>Add</button>
        </div>
      )}
      {error && <span className="job-board-error">{error}</span>}
    </div>
  );
}

// The result of "Research with Claude": proposed profile fields (website,
// type, employee count, ticker, revenue), interview questions, the briefing
// that would be appended to the notes, and its sources. Nothing is saved
// until Apply.
function ResearchPreview({ research, onApply, onDiscard }: any) {
  return (
    <div className="research-preview">
      <div className="research-preview-title">
        ✨ Claude's research
        {research.confidence !== 'high' && (
          <span className="research-confidence" title="How sure Claude is that it found the right company">
            {research.confidence} confidence
          </span>
        )}
      </div>
      <div className="research-fields">
        <ProposedField label="Website" proposed={research.website} current={research.current.website} />
        <ProposedField label="Logo URL" proposed={research.logo_url} current={research.current.logo_url} />
        <ProposedField label="Company Type" proposed={research.company_type} current={research.current.company_type} />
        <ProposedField label="Employee Count" proposed={research.employee_count} current={research.current.employee_count} />
        <ProposedField label="Ticker Symbol" proposed={research.ticker} current={research.current.ticker} />
        <ProposedField label="Gross Revenue" proposed={research.gross_revenue} current={research.current.gross_revenue} />
        {research.headquarters && <ProposedField label="Headquarters" proposed={research.headquarters} />}
        {research.founded && <ProposedField label="Founded" proposed={research.founded} />}
      </div>
      <div className="research-summary">{research.summary}</div>
      {research.interview_questions?.length > 0 && (
        <div className="research-questions">
          <div className="research-field-label">Interview questions to add</div>
          <ol>
            {research.interview_questions.map(q => <li key={q}>{q}</li>)}
          </ol>
        </div>
      )}
      {research.job_boards?.length > 0 && (
        <div className="research-questions">
          <div className="research-field-label">Job boards to add</div>
          <ul>
            {research.job_boards.map(url => (
              <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{jobBoardLabel(url)} ↗</a></li>
            ))}
          </ul>
        </div>
      )}
      {research.sources.length > 0 && (
        <div className="research-sources">
          Sources:{' '}
          {research.sources.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer">[{i + 1}]</a>
          ))}
        </div>
      )}
      <div className="research-actions">
        <button className="primary-btn" onClick={onApply}>Apply to fields</button>
        <button className="clear-btn" onClick={onDiscard}>Discard</button>
        <span className="hint">Apply sets the fields above, adds the questions to Interview Questions and the boards to Job Boards, and appends the briefing to Notes.</span>
      </div>
    </div>
  );
}

// Preset dropdown that still displays a custom stored value (e.g. free text
// saved through the MCP server) by listing it as an extra option.
function PresetSelect({ value, options, placeholder, onChange }: any) {
  const opts = value && !options.includes(value) ? [...options, value] : options;
  return (
    <select value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {opts.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  );
}

// A whole number that saves when left, or blank. Anything else goes back to the saved value.
function CountInput({ value, min, onSave, ...props }: any) {
  return (
    <input
      type="number" min={min} max={1000} step={1} defaultValue={value ?? ''} {...props}
      onBlur={e => {
        const n = e.target.value === '' ? null : Number(e.target.value);
        if (!e.target.validity.valid) e.target.value = value ?? '';
        else if (n !== (value ?? null)) onSave(n);
      }}
    />
  );
}

// Info page for one company: website, job boards, ticker symbol, gross
// revenue, free-form notes, interview questions, referrals (who has referred the candidate to
// its jobs), the favorite star and "Not Interested" flag (both the selected
// person's — `personName` — not the company's; the server clears one when
// the other is set, and the returned company reflects that), and the tracked
// jobs. Changes save automatically. `backLabel` names the view the page was
// opened from.
export default function CompanyPage({ company, jobs, contacts = [], personName, onBack, backLabel = 'Back to jobs', onSave, search, isAdmin = true }: any) {
  const who = personName ? ` for ${personName}` : '';
  const [website, setWebsite] = useState(company.website || '');
  const [ticker, setTicker] = useState(company.ticker || '');
  const [grossRevenue, setGrossRevenue] = useState(company.gross_revenue || '');
  const [note, setNote] = useState(company.note || '');
  const [questions, setQuestions] = useState(company.interview_questions || '');
  const [referrals, setReferrals] = useState(company.referrals || '');
  const noteTimer = useRef<any>(null);
  const questionsTimer = useRef<any>(null);
  const [researching, setResearching] = useState(false);
  const [research, setResearch] = useState<any>(null); // proposal awaiting Apply / Discard
  const [researchError, setResearchError] = useState<any>(null);

  useEffect(() => {
    setWebsite(company.website || '');
    setTicker(company.ticker || '');
    setGrossRevenue(company.gross_revenue || '');
    setNote(company.note || '');
    setQuestions(company.interview_questions || '');
    setReferrals(company.referrals || '');
    setResearch(null);
    setResearchError(null);
  }, [company.name]);

  useEffect(() => {
    if ((document.activeElement as any)?.name !== 'companyWebsite') setWebsite(company.website || '');
  }, [company.website]);

  // The server normalizes the ticker ("nasdaq: msft" → "MSFT"); show what it
  // kept once the save comes back, unless the field is being edited.
  useEffect(() => {
    if ((document.activeElement as any)?.name !== 'ticker') setTicker(company.ticker || '');
  }, [company.ticker]);

  // Ask Claude to research the company; the answer is shown as a proposal.
  const handleResearch = async () => {
    setResearching(true);
    setResearchError(null);
    setResearch(null);
    try {
      setResearch(await researchCompany(company.name));
    } catch (err) {
      setResearchError(err.message);
    } finally {
      setResearching(false);
    }
  };

  // Apply the proposal: researched values replace the profile fields (blank
  // ones leave the field alone), the questions are added to the list, and
  // the briefing is appended to the notes — one save, with the local field
  // state updated to match.
  const applyResearch = () => {
    const fields: any = {};
    for (const key of RESEARCHED_FIELDS) {
      if (research[key]) fields[key] = research[key];
    }
    clearTimeout(noteTimer.current);
    clearTimeout(questionsTimer.current);
    fields.note = note ? `${note}\n\n${research.note_section}` : research.note_section;
    fields.interview_questions = mergeQuestions(questions, research.interview_questions);
    fields.job_boards = mergeQuestions(company.job_boards, research.job_boards);
    if (fields.website) setWebsite(fields.website);
    if (fields.ticker) setTicker(fields.ticker);
    if (fields.gross_revenue) setGrossRevenue(fields.gross_revenue);
    setNote(fields.note);
    setQuestions(fields.interview_questions);
    setResearch(null);
    onSave(fields);
  };

  // Referrals are also added automatically when a job's Referred-by is set;
  // pick those up unless the field is being edited right now.
  useEffect(() => {
    if ((document.activeElement as any)?.name !== 'referrals') setReferrals(company.referrals || '');
  }, [company.referrals]);

  const saveReferrals = () => {
    const tidy = parseNames(referrals).join(', ');
    setReferrals(tidy);
    if (tidy !== (company.referrals || '')) onSave({ referrals: tidy });
  };

  useEffect(() => () => { clearTimeout(noteTimer.current); clearTimeout(questionsTimer.current); }, []);

  const saveNote = (text) => {
    if (text !== (company.note || '')) onSave({ note: text });
  };

  const handleNoteChange = (e) => {
    const text = e.target.value;
    setNote(text);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => saveNote(text), 800);
  };

  // Interview questions: one per line, saved like the notes (debounced, and
  // on blur). The server tidies the list (blank lines, list markers, dupes).
  const saveQuestions = (text) => {
    if (text !== (company.interview_questions || '')) onSave({ interview_questions: text });
  };

  const handleQuestionsChange = (e) => {
    const text = e.target.value;
    setQuestions(text);
    clearTimeout(questionsTimer.current);
    questionsTimer.current = setTimeout(() => saveQuestions(text), 800);
  };

  const companyJobs = [...jobs].sort((a, b) => b.date_found.localeCompare(a.date_found));

  return (
    <div className="company-page">
      <button className="clear-btn back-btn" onClick={onBack}>← {backLabel}</button>

      <div className="company-card">
        <div className="company-header">
          <h2>
            <button
              className={`fav-toggle${company.favorite ? ' is-favorite' : ''}`}
              onClick={() => onSave({ favorite: !company.favorite })}
              title={company.favorite ? `Remove from favorites${who}` : `Mark as favorite${who} — searched first in every job search, and its jobs are listed first${company.not_interested ? ' (clears Not Interested)' : ''}`}
              aria-label={company.favorite ? 'Remove from favorites' : 'Mark as favorite'}
            >
              {company.favorite ? '★' : '☆'}
            </button>
            <CompanyMark name={company.name} logo={company.logo_url} />
            {company.name}
          </h2>
          <div className="company-header-actions">
            <CompanySearchButton company={company} search={search} personName={personName} />
            {isAdmin && (
              <button
                className="clear-btn research-btn"
                onClick={handleResearch}
                disabled={researching}
                title="Have Claude search the web for this company and propose values for the fields below"
              >
                {researching ? '⏳ Researching…' : '✨ Research with Claude'}
              </button>
            )}
            {/* Per person, like the star — so a user sets their own. */}
            <label className="checkbox-label ni-toggle" title={`Hide this company's jobs from the job list${who}${company.favorite ? ' (clears the favorite star)' : ''}`}>
              <input
                type="checkbox"
                checked={Boolean(company.not_interested)}
                onChange={e => onSave({ not_interested: e.target.checked })}
              />
              Not Interested
            </label>
          </div>
        </div>
        {Boolean(company.not_interested) && (
          <div className="ni-notice">Jobs from this company are hidden from {personName ? `${personName}'s` : 'the'} job list by default.</div>
        )}
        {company.at_application_limit && (
          <div className="ni-notice">
            {personName || 'You'} {personName ? 'has' : 'have'} {company.open_applications} open application{company.open_applications === 1 ? '' : 's'} here, and the company allows {company.max_open_applications}. Job searches skip it until one closes.
          </div>
        )}
        {researching && (
          <div className="research-progress">Claude is searching the web for {company.name} — this usually takes a minute or two.</div>
        )}
        {researchError && <div className="error-banner research-error">{researchError}</div>}
        {research && (
          <ResearchPreview research={research} onApply={applyResearch} onDiscard={() => setResearch(null)} />
        )}
        {isAdmin ? (
          <div className="company-fields">
            <div className="company-fields-row">
              <label>
                Company Type
                <PresetSelect
                  value={company.company_type || ''}
                  options={COMPANY_TYPES}
                  placeholder="Unknown"
                  onChange={company_type => onSave({ company_type })}
                />
              </label>
              <label>
                Employee Count
                <PresetSelect
                  value={company.employee_count || ''}
                  options={EMPLOYEE_COUNTS}
                  placeholder="Unknown"
                  onChange={employee_count => onSave({ employee_count })}
                />
              </label>
            </div>
            <div className="company-fields-row">
              <label>
                Most open applications allowed
                <CountInput
                  key={`max ${company.name} ${company.max_open_applications}`} value={company.max_open_applications} min={1}
                  placeholder="No limit known"
                  title="How many applications this company lets one person have open at once. Job searches skip the company while that many are open. Applied, No Response, Interviewing and Offer count as open."
                  onSave={max_open_applications => onSave({ max_open_applications })}
                />
              </label>
              {company.max_open_applications != null && (
                <label>
                  Open here but not in JobTracker
                  <CountInput
                    key={`other ${company.name} ${company.other_applications}`} value={company.other_applications} min={0}
                    placeholder="0"
                    title={`Applications open at this company that JobTracker doesn't track${who}. They count toward the limit.`}
                    onSave={n => onSave({ other_applications: n ?? 0 })}
                  />
                </label>
              )}
            </div>
            <label>
              Website
              <input
                name="companyWebsite" value={website}
                onChange={e => setWebsite(e.target.value)}
                onBlur={() => { if (website !== (company.website || '')) onSave({ website }); }}
                placeholder="https://..."
              />
            </label>
            <label>
              Logo URL
              <input key={company.name + company.logo_url} type="url" defaultValue={company.logo_url || ''}
                placeholder="https://…" onBlur={e => {
                  const logo_url = e.target.value.trim();
                  if (logo_url !== (company.logo_url || '')) onSave({ logo_url });
                }} />
            </label>
            <JobBoards company={company} onSave={onSave} editable />
            <div className="company-fields-row">
              <label>
                <span className="company-field-title">
                  Ticker Symbol
                  {company.ticker && (
                    <a className="ticker-link" href={tickerHref(company.ticker)} target="_blank" rel="noopener noreferrer" title="Open on Fidelity research">
                      {company.ticker} on Fidelity ↗
                    </a>
                  )}
                </span>
                <input
                  name="ticker"
                  value={ticker}
                  onChange={e => setTicker(e.target.value)}
                  onBlur={() => { if (ticker.trim() !== (company.ticker || '')) onSave({ ticker: ticker.trim() }); }}
                  placeholder="MSFT (if publicly traded)"
                  title="Stock symbol of a publicly traded company; links to Fidelity's research page"
                />
              </label>
              <label>
                Gross Revenue
                <input
                  value={grossRevenue}
                  onChange={e => setGrossRevenue(e.target.value)}
                  onBlur={() => { if (grossRevenue.trim() !== (company.gross_revenue || '')) onSave({ gross_revenue: grossRevenue.trim() }); }}
                  placeholder="$245.1B (FY2024)"
                  title="Current annual gross revenue, if available"
                />
              </label>
            </div>
            <label>
              Referrals
              <input
                name="referrals"
                value={referrals}
                onChange={e => setReferrals(e.target.value)}
                onBlur={saveReferrals}
                placeholder="People who have referred you to this company's jobs — comma separated"
                title="Offered as a drop-down for Referred by on this company's jobs. A new Referred-by name is added here automatically."
              />
            </label>
            <label>
              Notes
              <textarea
                value={note}
                onChange={handleNoteChange}
                onBlur={() => { clearTimeout(noteTimer.current); saveNote(note); }}
                placeholder="Anything worth remembering about this company — culture, contacts, interview history..."
              />
            </label>
            <label>
              Interview Questions
              <textarea
                className="questions-textarea"
                value={questions}
                onChange={handleQuestionsChange}
                onBlur={() => { clearTimeout(questionsTimer.current); saveQuestions(questions); }}
                placeholder={'Questions to ask this company in an interview — one per line.\n✨ Research with Claude adds questions grounded in what it finds.'}
              />
            </label>
          </div>
        ) : (
          // Read-only company info for non-admins (they still set their own flags).
          <div className="company-fields company-fields-readonly">
            {(company.company_type || company.employee_count || company.ticker || company.gross_revenue) && (
              <div className="company-fields-row">
                {company.company_type && <div><strong>Type:</strong> {company.company_type}</div>}
                {company.employee_count && <div><strong>Employees:</strong> {company.employee_count}</div>}
                {company.ticker && (
                  <div>
                    <strong>Ticker:</strong>{' '}
                    <a className="ticker-link" href={tickerHref(company.ticker)} target="_blank" rel="noopener noreferrer" title="Open on Fidelity research">{company.ticker}</a>
                  </div>
                )}
                {company.gross_revenue && <div><strong>Revenue:</strong> {company.gross_revenue}</div>}
              </div>
            )}
            {company.website && (
              <div><strong>Website:</strong> <a href={company.website} target="_blank" rel="noopener noreferrer">{company.website}</a></div>
            )}
            <JobBoards company={company} onSave={onSave} editable={false} />
            {company.referrals && <div><strong>Referrals:</strong> {company.referrals}</div>}
            {company.note && <div className="note-readonly">{company.note}</div>}
            {company.interview_questions && (
              <div>
                <strong>Interview questions:</strong>
                <ol className="questions-list">
                  {parseQuestions(company.interview_questions).map(q => <li key={q}>{q}</li>)}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>

      {contacts.length > 0 && (
        <div className="company-card company-contacts">
          <div className="company-jobs-title">Contacts</div>
          <ul className="company-contact-list">
            {contacts.map(c => (
              <li key={c.id}>
                <ContactAvatar contact={c} size={24} />
                <strong>{c.name}</strong>
                {c.title && <span className="hint"> · {c.title}</span>}
                {c.email && <> · <a href={`mailto:${c.email}`}>{c.email}</a></>}
                {c.linkedin && <> · <a href={c.linkedin} target="_blank" rel="noopener noreferrer">LinkedIn ↗</a></>}
                {c.interview_count > 0 && <span className="hint"> · {c.interview_count} interview{c.interview_count === 1 ? '' : 's'}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="company-jobs">
        <div className="company-jobs-title">
          {companyJobs.length} tracked job{companyJobs.length === 1 ? '' : 's'}
        </div>
        {companyJobs.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th style={{ width: '12%' }}>Found</th>
                  <th style={{ width: '36%' }}>Title</th>
                  <th style={{ width: '12%' }}>Level</th>
                  <th style={{ width: '14%' }}>Salary</th>
                  <th style={{ width: '13%' }}>Status</th>
                  <th style={{ width: '13%' }}>Referred by</th>
                </tr>
              </thead>
              <tbody>
                {companyJobs.map(job => (
                  <tr key={job.id}>
                    <td className="cell-date">{job.date_found}</td>
                    <td className="cell-title">
                      <a href={jobHref(job.url)} target="_blank" rel="noopener noreferrer">{job.title}</a>
                    </td>
                    <td>{job.level}</td>
                    <td>{formatSalaryRange(job) ?? job.salary}</td>
                    <td style={{ color: STATUS_COLORS[job.status] || 'inherit', fontWeight: 600 }}>{job.status}</td>
                    <td>{job.referred_by || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
