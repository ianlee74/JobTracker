import { useState } from 'react';
import { SEARCH_FIELDS } from '../shared/search-fields';
import { fillSearchFields, runSearchNow } from './api';
import { desktop } from './desktop';

// Settings → Job search for one person: the structured search configuration (Special
// instructions last), "Fill fields from text…", the schedule, and the run limits. The values
// are part of the Settings form (saved with Save settings); Run now uses the saved values.

const DAYS = [
  [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']
] as const;

export const searchValuesFrom = (s) => ({
  ...Object.fromEntries(SEARCH_FIELDS.map(f => [f.key, s[f.key] || ''])),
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
  search_enabled: v.search_enabled,
  search_schedule: { days: v.days, time: v.time },
  search_use_windows_task: v.search_use_windows_task,
  search_max_jobs: Number(v.search_max_jobs) || 10,
  search_max_minutes: Number(v.search_max_minutes) || 30
});

function FillDialog({ current, onApply, onClose }) {
  const [text, setText] = useState(current.search_instructions || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<any>(null);
  const [proposal, setProposal] = useState<any>(null);
  const [picked, setPicked] = useState<any>({});

  const propose = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await fillSearchFields(text);
      setProposal(r.fields);
      setPicked(Object.fromEntries(SEARCH_FIELDS.map(f => [f.key, !!r.fields[f.key] && r.fields[f.key] !== current[f.key]])));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    onApply(Object.fromEntries(SEARCH_FIELDS.filter(f => picked[f.key]).map(f => [f.key, proposal[f.key]])));
    onClose();
  };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="add-job-form fill-dialog" role="dialog" aria-modal="true" aria-labelledby="fill-title">
        <div className="form-title" id="fill-title">Fill fields from text</div>
        {!proposal ? (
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
            <p className="settings-hint">Tick the fields to fill. Unticked fields keep their current value.</p>
            <div className="fill-proposals">
              {SEARCH_FIELDS.map(f => (
                <label key={f.key} className={`fill-row${proposal[f.key] ? '' : ' empty'}`}>
                  <input type="checkbox" checked={!!picked[f.key]} disabled={!proposal[f.key]} onChange={e => setPicked(p => ({ ...p, [f.key]: e.target.checked }))} />
                  <span className="fill-label">{f.label}</span>
                  <span className="fill-col">
                    <span className="fill-head">Proposed</span>
                    <span className="fill-value">{proposal[f.key] || '—'}</span>
                  </span>
                  <span className="fill-col">
                    <span className="fill-head">Now</span>
                    <span className="fill-value">{current[f.key] || '—'}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="settings-actions-inline">
              <button type="button" className="primary-btn" onClick={apply} disabled={!Object.values(picked).some(Boolean)}>Fill ticked fields</button>
              <button type="button" className="clear-btn" onClick={() => setProposal(null)}>Back</button>
              <button type="button" className="clear-btn" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function SearchSettings({ personId, value, onChange, blocker, dirty, aiReady, onOpenSearches, onOpenSection, intro }: any) {
  const [fillOpen, setFillOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [msg, setMsg] = useState<any>(null);
  const set = (patch) => onChange({ ...value, ...patch });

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
        {' '}<button type="button" className="link-btn" onClick={() => setFillOpen(true)}>Fill fields from text…</button>
      </p>
      <p className="settings-hint">Every search checks this person's favorite companies first, then searches everywhere else. To add one, click its ★ in Companies.</p>
      {SEARCH_FIELDS.map(f => (
        <div className="settings-row stacked" key={f.key}>
          <label htmlFor={`settings-${f.key}`}>{f.label}</label>
          <div className="settings-field">
            <textarea
              id={`settings-${f.key}`}
              rows={f.key === 'search_profile' || f.key === 'search_requirements' || f.key === 'search_instructions' ? 5 : 3}
              value={value[f.key]}
              onChange={e => set({ [f.key]: e.target.value })}
            />
            <span className="settings-hint">{f.hint}</span>
          </div>
        </div>
      ))}

      <h3 className="settings-subhead">Schedule and limits</h3>
      <div className="settings-row">
        <div className="settings-label">Automatic search</div>
        <div className="settings-field">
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
      {fillOpen && <FillDialog current={value} onApply={(patch) => set(patch)} onClose={() => setFillOpen(false)} />}
    </section>
  );
}
