import { useEffect, useRef, useState } from 'react';
import { normalizeCriteria, type SearchCriteria } from '../shared/search-criteria';
import { SEARCH_FIELDS } from '../shared/search-fields';
import { draftFromResume, fillSearchFields, runSearchNow } from './api';
import { desktop } from './desktop';
import { BenefitQuestions, LocationQuestions, PayQuestions, TextQuestion } from './SearchQuestions';
import SearchReview from './SearchReview';
import { DRAFT_KEYS } from './setup';

// Settings → Job search for one person: the structured search configuration (Special
// instructions last), "Fill fields from text…", the schedule, and the run limits. The values
// are part of the Settings form (saved with Save settings); Run now uses the saved values.

const DAYS = [
  [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']
] as const;

export const searchValuesFrom = (s) => ({
  ...Object.fromEntries(SEARCH_FIELDS.map(f => [f.key, s[f.key] || ''])),
  search_criteria: normalizeCriteria(s.search_criteria),
  search_enabled: !!s.search_enabled,
  days: s.search_schedule?.days ?? [1, 2, 3, 4, 5],
  time: s.search_schedule?.time ?? '07:00',
  search_use_windows_task: !!s.search_use_windows_task,
  search_max_jobs: s.search_max_jobs ?? 10,
  search_max_minutes: s.search_max_minutes ?? 30
});

// What Save settings sends.
export const searchPayload = (v) => ({
  ...Object.fromEntries(SEARCH_FIELDS.map(f => [f.key, v[f.key]])),
  search_criteria: v.search_criteria,
  search_enabled: v.search_enabled,
  search_schedule: { days: v.days, time: v.time },
  search_use_windows_task: v.search_use_windows_task,
  search_max_jobs: Number(v.search_max_jobs) || 10,
  search_max_minutes: Number(v.search_max_minutes) || 30
});

// The fields a dialog row can fill; the home area sits inside the structured requirements.
const AREA = { key: 'area', label: 'Where you live' };
const valueOf = (v, key) => (key === 'area' ? v.search_criteria.area : v[key]);

/** The AI's proposals next to the current values, from pasted text or (resumeOf = person id) their resume. */
function FillDialog({ current, resumeOf, onApply, onClose }: any) {
  const rows = resumeOf ? [...SEARCH_FIELDS.filter(f => (DRAFT_KEYS as readonly string[]).includes(f.key)), AREA] : SEARCH_FIELDS;
  const [text, setText] = useState(current.search_instructions || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<any>(null);
  const [proposal, setProposal] = useState<any>(null);
  const [picked, setPicked] = useState<any>({});

  const propose = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = resumeOf ? await draftFromResume(resumeOf, current) : await fillSearchFields(text);
      setProposal(r.fields);
      setPicked(Object.fromEntries(rows.map(f => [f.key, !!r.fields[f.key] && r.fields[f.key] !== valueOf(current, f.key)])));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // The resume needs no text first: read it as the dialog opens.
  const asked = useRef(false);
  useEffect(() => { if (resumeOf && !asked.current) { asked.current = true; propose(); } }, []);

  const apply = () => {
    const { area, ...fields } = Object.fromEntries(rows.filter(f => picked[f.key]).map(f => [f.key, proposal[f.key]]));
    onApply(area ? { ...fields, search_criteria: { ...current.search_criteria, area } } : fields);
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="add-job-form fill-dialog" role="dialog" aria-modal="true" aria-labelledby="fill-title">
        <div className="form-title" id="fill-title">{resumeOf ? 'Update from your resume' : 'Fill fields from text'}</div>
        {!proposal && resumeOf ? (
          <>
            {error ? <div className="error-banner">{error}</div> : <p role="status"><span className="spinner" aria-hidden="true" /> Reading your resume…</p>}
            <div className="settings-actions-inline">
              {error && <button type="button" className="primary-btn" onClick={propose} disabled={busy}>Try again</button>}
              <button type="button" className="clear-btn" onClick={onClose}>Cancel</button>
            </div>
          </>
        ) : !proposal ? (
          <>
            <p className="settings-hint">Paste anything that describes this search: an old search skill, notes, or a resume summary. The AI proposes a value for each field; you choose what to keep. Nothing is saved until you save settings.</p>
            <textarea className="fill-text" rows={14} value={text} onChange={e => setText(e.target.value)} disabled={busy} autoFocus />
            {error && <div className="error-banner">{error}</div>}
            <div className="settings-actions-inline">
              <button type="button" className="primary-btn" onClick={propose} disabled={busy || !text.trim()}>{busy ? 'Reading…' : 'Propose values'}</button>
              <button type="button" className="clear-btn" onClick={onClose} disabled={busy}>Cancel</button>
            </div>
          </>
        ) : (
          <>
            <p className="settings-hint">Tick the fields to fill. Unticked fields keep their current value. Nothing is saved until you save settings.</p>
            <div className="fill-proposals">
              {rows.map(f => (
                <label key={f.key} className={`fill-row${proposal[f.key] ? '' : ' empty'}`}>
                  <input type="checkbox" checked={!!picked[f.key]} disabled={!proposal[f.key]} onChange={e => setPicked(p => ({ ...p, [f.key]: e.target.checked }))} />
                  <span className="fill-label">{f.label}</span>
                  <span className="fill-col">
                    <span className="fill-head">Proposed</span>
                    <span className="fill-value">{proposal[f.key] || '—'}</span>
                  </span>
                  <span className="fill-col">
                    <span className="fill-head">Now</span>
                    <span className="fill-value">{valueOf(current, f.key) || '—'}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="settings-actions-inline">
              <button type="button" className="primary-btn" onClick={apply} disabled={!Object.values(picked).some(Boolean)}>Fill ticked fields</button>
              {!resumeOf && <button type="button" className="clear-btn" onClick={() => setProposal(null)}>Back</button>}
              <button type="button" className="clear-btn" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Whether and when searches run by themselves. */
export function ScheduleFields({ value, onChange: set }) {
  return (
    <>
      <label className="check-line">
        <input type="checkbox" checked={value.search_enabled} onChange={e => set({ search_enabled: e.target.checked })} />
        Run this search on a schedule
      </label>
      {value.search_enabled && (
        <>
          <div className="day-picks" role="group" aria-label="Days">
            {DAYS.map(([d, label]) => (
              <label key={d} className={`day-pick${value.days.includes(d) ? ' on' : ''}`}>
                <input type="checkbox" checked={value.days.includes(d)} onChange={e => set({ days: e.target.checked ? [...value.days, d].sort() : value.days.filter(x => x !== d) })} />
                {label}
              </label>
            ))}
            <input type="time" className="time-pick" value={value.time} onChange={e => set({ time: e.target.value })} aria-label="Time" />
          </div>
          {!value.days.length && <span className="settings-warn">⚠ Pick at least one day.</span>}
          <label className="check-line">
            <input type="checkbox" checked={value.search_use_windows_task} onChange={e => set({ search_use_windows_task: e.target.checked })} />
            {desktop?.platform === 'darwin'
              ? 'Also run when JobTracker is closed (a macOS launch agent; you need to be logged in to your Mac)'
              : 'Also run when JobTracker is closed (a Windows scheduled task; you need to be signed in to Windows)'}
          </label>
          <span className="settings-hint">While JobTracker is open (or in the tray) it runs the search at this time; if it was closed then, it catches up when it starts.</span>
        </>
      )}
    </>
  );
}

export default function SearchSettings({ personId, value, onChange, blocker, dirty, aiReady, onOpenSearches, onOpenSection, onWalkThrough, hasResume, intro, discards }: any) {
  const [fillOpen, setFillOpen] = useState<false | 'text' | 'resume'>(false);
  // Counts the clicks on Analyze: each one starts the review over.
  const [review, setReview] = useState(0);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState<any>(null);
  const set = (patch) => onChange({ ...value, ...patch });
  const setCriteria = (patch: Partial<SearchCriteria>) => set({ search_criteria: { ...value.search_criteria, ...patch } });
  const criteria = { value: value.search_criteria, onChange: setCriteria };
  const text = (field: string, rows = 3) => <TextQuestion field={field} rows={rows} value={value[field]} onChange={v => set({ [field]: v })} />;

  const runNow = async () => {
    setRunning(true);
    setMsg(null);
    try {
      await runSearchNow(personId);
      setMsg({ ok: true, text: 'Started. Follow it in Searches.' });
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    } finally {
      setRunning(false);
    }
  };

  const noAi = !dirty && !blocker && !aiReady;
  const runBlocker = dirty ? 'Save settings first: Run now uses the saved configuration.'
    : blocker || (noAi
      ? <>No AI provider is ready. Set one up in <button type="button" className="link-btn" onClick={() => onOpenSection?.('ai')}>Settings → AI</button>.</>
      : null);

  return (
    <section className="settings-section" aria-labelledby="settings-job-search">
      <h2 id="settings-job-search">Job search</h2>
      {intro}
      <p className="settings-hint">
        Everything the AI needs to search for this person's jobs. JobTracker's own searches and searches run from Claude (get_search_config) both use it.
      </p>
      <div className="settings-actions-inline">
        <button type="button" className="clear-btn" onClick={onWalkThrough}>Walk me through it</button>
        <button type="button" className="clear-btn" disabled={!aiReady || !hasResume} title={!hasResume ? 'Choose a resume in Resume & documents first' : !aiReady ? 'Set up a provider in AI first' : undefined} onClick={() => setFillOpen('resume')}>Update from resume…</button>
        <button type="button" className="clear-btn" disabled={!aiReady} title={aiReady ? 'Check these answers for conflicts with each other and with the resume' : 'Set up a provider in AI first'} onClick={() => setReview(n => n + 1)}>Analyze</button>
        <button type="button" className="link-btn" onClick={() => setFillOpen('text')}>Fill fields from text…</button>
      </div>
      {review > 0 && <SearchReview key={`${personId}-${review}`} personId={personId} value={value} onChange={onChange} discards={discards} onClose={() => setReview(0)} />}
      <p className="settings-hint">Every search checks this person's favorite companies first, then searches everywhere else. To add one, click its ★ in Companies.</p>
      <h3 className="settings-subhead">You and the work</h3>
      {text('search_profile', 5)}
      {text('search_roles')}
      {text('search_industries')}
      <h3 className="settings-subhead">Location</h3>
      <LocationQuestions {...criteria} />
      <h3 className="settings-subhead">Pay and job type</h3>
      <PayQuestions {...criteria} />
      <h3 className="settings-subhead">Benefits</h3>
      <BenefitQuestions {...criteria} />
      <h3 className="settings-subhead">Avoid or insist on</h3>
      {text('search_avoid')}
      {text('search_requirements', 5)}
      <h3 className="settings-subhead">Cover letters</h3>
      {text('cover_letter_instructions', 5)}
      <h3 className="settings-subhead">Optional extras</h3>
      {text('search_categories')}
      {text('search_report_extras')}
      <button type="button" className="link-btn q-link" onClick={onOpenSearches}>See past reports in Searches</button>
      {text('search_instructions', 5)}

      <h3 className="settings-subhead">Schedule and limits</h3>
      <div className="settings-row">
        <div className="settings-label">Automatic search</div>
        <div className="settings-field">
          <ScheduleFields value={value} onChange={set} />
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-label">Limits</div>
        <div className="settings-field limits-line">
          <label>Add at most <input type="number" min={1} max={100} value={value.search_max_jobs} onChange={e => set({ search_max_jobs: e.target.value })} /> jobs</label>
          <label>Stop after <input type="number" min={1} max={240} value={value.search_max_minutes} onChange={e => set({ search_max_minutes: e.target.value })} /> minutes</label>
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-label">Run now</div>
        <div className="settings-field">
          <div className="settings-actions-inline">
            <button type="button" className="clear-btn" onClick={runNow} disabled={running || !!runBlocker}>{running ? 'Starting…' : 'Run search now'}</button>
            <button type="button" className="link-btn" onClick={onOpenSearches}>Open Searches</button>
          </div>
          {runBlocker && <span className="settings-hint">{runBlocker}</span>}
          {msg && <span className={msg.ok ? 'settings-ok' : 'settings-warn'}>{msg.text}</span>}
        </div>
      </div>
      {fillOpen && <FillDialog current={value} resumeOf={fillOpen === 'resume' ? personId : null} onApply={(patch) => set(patch)} onClose={() => setFillOpen(false)} />}
    </section>
  );
}
