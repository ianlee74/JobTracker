import React, { useEffect, useId, useRef, useState } from 'react';
import { CUSTOM_REASONS_LIST_ID, DUPLICATE_REASON, REASON_GROUPS } from './constants';
import JobSummary from './JobSummary';
import { reasonFields, reasonsOf } from './reasons';

// "Why aren't you interested?": the reasons a job was passed on, several at a time. Shown in the
// job's details, under its row in the table, and (ReasonFields alone) in the add and edit form.

const GROUPS = [...REASON_GROUPS, { name: 'Other', reasons: ['Other'] }]
  .map(g => (g.name === 'The listing' ? { ...g, reasons: [...g.reasons, DUPLICATE_REASON] } : g));
const SHOWN_SKILLS = 15;

function Chip({ on, onClick, children, skill = false }: any) {
  return <button type="button" className={skill ? 'pick-chip skill' : 'pick-chip'} aria-pressed={on} onClick={onClick}>{skill && on && '✓ '}{children}</button>;
}

/** The skills the posting asks for, to tap; typing finds one used before or adds a new one. */
function MissingSkills({ job, skills, knownSkills, onChange, onReadPosting, reading }: any) {
  const [typed, setTyped] = useState('');
  const id = useId();
  const posted = (job?.posting_skills || '').split('\n').filter(Boolean);
  const key = (s) => s.toLowerCase();
  const has = (list, s) => list.some(x => key(x) === key(s));
  const all: string[] = [];
  for (const s of [...posted, ...knownSkills, ...skills]) if (!has(all, s)) all.push(s);
  const first = posted.length ? posted : knownSkills.slice(0, SHOWN_SKILLS);
  const word = typed.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const shown = all.filter(s => has(skills, s) || (word ? key(s).includes(key(word)) : has(first, s)));
  const toggle = (s) => { onChange(has(skills, s) ? skills.filter(x => key(x) !== key(s)) : [...skills, s]); setTyped(''); };
  const add = () => {
    if (!word) return;
    if (!has(skills, word)) onChange([...skills, all.find(s => key(s) === key(word)) ?? word]);
    setTyped('');
  };
  return <div className="missing-skills" role="group" aria-label="Missing skills">
    <label htmlFor={id}>Which skills are you missing?</label>
    <p>{posted.length ? 'These come from the job posting. Tap the ones you lack.'
      : `This posting hasn't been read for skills yet${knownSkills.length ? ", so these are ones you've picked before" : ''}.`}</p>
    {!posted.length && onReadPosting && <button type="button" className="outline-btn" disabled={reading} onClick={onReadPosting}>
      {reading ? 'Reading the posting…' : 'Get skills from the posting'}</button>}
    {shown.length > 0 && <div className="pick-chips">{shown.map(s => <Chip key={s} skill on={has(skills, s)} onClick={() => toggle(s)}>{s}</Chip>)}</div>}
    <div className="add-skill">
      <input id={id} value={typed} placeholder="Find or add a skill" onChange={e => setTyped(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      <button type="button" className="outline-btn" disabled={!word} onClick={add}>Add</button>
    </div>
  </div>;
}

/** The reasons, grouped, with what some of them ask next. value and onChange: see reasonsOf. */
export function ReasonFields({ job, value, onChange, knownSkills = [], onReadPosting, reading, canHideCompany }: any) {
  const { picks, other, skills, hideCompany } = value;
  const id = useId();
  const set = (more) => onChange({ ...value, ...more });
  // A duplicate post is not a reason to pass on the job, so it goes with no other.
  const toggle = (reason) => set({
    picks: picks.includes(reason) ? picks.filter(p => p !== reason)
      : reason === DUPLICATE_REASON ? [reason] : [...picks.filter(p => p !== DUPLICATE_REASON), reason],
  });
  return <div className="reason-fields">
    {GROUPS.map(g => <React.Fragment key={g.name}>
      <div className="reason-group" role="group" aria-label={g.name}>
        <span>{g.name}</span>
        <div className="pick-chips">{g.reasons.map(r => <Chip key={r} on={picks.includes(r)} onClick={() => toggle(r)}>{r === 'Other' ? 'Something else' : r}</Chip>)}</div>
      </div>
      {g.name === 'My fit' && picks.includes('Not Qualified') && <MissingSkills job={job} skills={skills} knownSkills={knownSkills}
        onChange={next => set({ skills: next })} onReadPosting={onReadPosting} reading={reading} />}
    </React.Fragment>)}
    {picks.includes('Other') && <div className="reason-other">
      <label htmlFor={id}>What was it?</label>
      <input id={id} value={other} list={CUSTOM_REASONS_LIST_ID} onChange={e => set({ other: e.target.value })} />
    </div>}
    {picks.includes(DUPLICATE_REASON) && <p>This job will be marked Duplicate. It leaves your list and doesn't count as a job you passed on.</p>}
    {canHideCompany && picks.includes('Not Interested in Company') && <label className="hide-company">
      <input type="checkbox" checked={hideCompany} onChange={e => set({ hideCompany: e.target.checked })} />
      <span>Hide all jobs from {job.company} from now on</span>
    </label>}
  </div>;
}

/** What the job is and the skills it asks for, to decide by. The table's row already shows the summary. */
function JobReminder({ job, summaryShown, onReadPosting, reading }: any) {
  const skills = (job.posting_skills || '').split('\n').filter(Boolean);
  const summary = !summaryShown && (job.summary || job.expectations);
  const unread = !job.summary && !skills.length && onReadPosting;
  if (!summary && !skills.length && !unread) return null;
  return <div className="job-reminder" role="group" aria-label="About this job">
    {summary && <div className="job-summary"><h4>Summary</h4><JobSummary job={job} /></div>}
    {skills.length > 0 && <div><h4>Skills it asks for</h4><p>{skills.join(', ')}</p></div>}
    {unread && <><p>This job has no summary yet.</p>
      <button type="button" className="outline-btn" disabled={reading} onClick={onReadPosting}>{reading ? 'Reading the posting…' : 'Summarize the posting'}</button></>}
  </div>;
}

/**
 * The whole question. onDecide(job, fields, { hideCompany }) saves, and resolves to the saved job or
 * null; onClose is called once it is answered. onCancel leaves the job as it was.
 */
export default function PassReasons({ job, actions, focus = false, summaryShown = false, onClose, onCancel }: any) {
  const [value, setValue] = useState(() => reasonsOf(job));
  const [saving, setSaving] = useState(false);
  const heading = useRef<any>(null);
  const id = useId();
  useEffect(() => {
    if (focus) heading.current?.focus();
    // In the table it opens below the row, which can be the last one in view.
    heading.current?.closest('tr')?.scrollIntoView({ block: 'nearest' });
    actions.onDismissDecided(); // the last decision's Undo message would cover the choices
  }, []);
  const decide = async (picked) => {
    setSaving(true);
    const saved = await actions.onDecide(job, reasonFields(picked), { hideCompany: picked.hideCompany && picked.picks.includes('Not Interested in Company') });
    setSaving(false);
    if (saved) onClose();
  };
  const onReadPosting = actions.canSummarize && job.url ? () => actions.onSummarize(job) : undefined;
  const reading = actions.summarizingIds.has(job.id);
  return <section className="pass-reasons" aria-labelledby={id}>
    <h3 id={id} ref={heading} tabIndex={-1}>Why aren't you interested?</h3>
    <p>Pick all that apply. Your searches and analytics learn from this.</p>
    <JobReminder job={job} summaryShown={summaryShown} onReadPosting={onReadPosting} reading={reading} />
    <ReasonFields job={job} value={value} onChange={setValue} knownSkills={actions.knownSkills}
      canHideCompany={!actions.flaggedCompanies.has(job.company)}
      onReadPosting={onReadPosting} reading={reading} />
    <div className="form-actions">
      <button type="button" className="primary-btn" disabled={saving || !value.picks.length} onClick={() => decide(value)}>Save</button>
      <button type="button" className="clear-btn" disabled={saving} onClick={() => decide(reasonsOf(null))}>Skip the reason</button>
      <button type="button" className="link-btn" disabled={saving} onClick={onCancel}>Cancel</button>
    </div>
  </section>;
}
