import { EmailTag } from './JobEmails';
import CompanyMark from './CompanyMark';
import React, { useEffect, useRef, useState } from 'react';
import { STATUSES, STATUS_COLORS, LEVELS, REJECTION_REASONS, STALE_APPLIED_DAYS, CUSTOM_REASONS_LIST_ID, formatSalaryRange, formatDollars, jobHref, parseSkills, isRecentlyAdded, addedTitle, DOC_KINDS } from './constants';
import { documentUrl } from './api';
import { ApplyTag } from './BulkApply';
import { applyTag, canSelect } from './bulk';
import SkillsPicker from './SkillsPicker';
import ConfirmButton from './InlineConfirm';

// Autosaving textarea bound to one of a job's note fields: `note` (the
// admin's) or `user_note` (the candidate's own).
export function NoteInput({ job, field = 'note', placeholder = 'Add a note...', onUpdate }: any) {
  const [value, setValue] = useState(job[field] || '');
  const timer = useRef<any>(null);
  const latest = useRef(value);
  const box = useRef<any>(null);

  // Sync external note changes (edit form, MCP refresh) — but never while the
  // user is typing here, so in-flight keystrokes aren't clobbered.
  useEffect(() => {
    if (document.activeElement !== box.current) {
      setValue(job[field] || '');
      latest.current = job[field] || '';
    }
  }, [job.id, job[field]]);

  const save = (text) => {
    if (text === job[field]) return;
    onUpdate(job.id, { [field]: text });
  };

  const handleChange = (e) => {
    const text = e.target.value;
    setValue(text);
    latest.current = text;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(latest.current), 800);
  };

  const handleBlur = () => {
    clearTimeout(timer.current);
    save(latest.current);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <textarea
      ref={box}
      className="note-input" aria-label={field === "note" ? "Notes" : "Candidate notes"}
      placeholder={placeholder}
      value={value}
      onChange={handleChange}
      onBlur={handleBlur}
    />
  );
}

// The other party's note, shown but not editable (empty renders a dash).
export function ReadOnlyNote({ text }: any) {
  return text
    ? <div className="note-readonly">{text}</div>
    : <div className="note-readonly note-empty">—</div>;
}

// Autosaving, comma-delimited list of the skills a "Not Qualified" job wanted
// that the candidate lacks; previously entered skills can be ticked from a
// multi-select menu. Typed text saves after a pause, picks save at once.
function MissingSkillsInput({ job, knownSkills, onUpdate, onDone }: any) {
  const stored = job.missing_skills || '';
  const [text, setText] = useState(stored);
  const timer = useRef<any>(null);
  const latest = useRef(stored);
  const editing = useRef(false); // true between the first change and the commit

  // Sync external changes (edit form, MCP refresh) — but never mid-edit, so
  // in-flight keystrokes aren't clobbered.
  useEffect(() => {
    if (!editing.current) {
      setText(stored);
      latest.current = stored;
    }
  }, [job.id, stored]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const save = (value) => {
    const skills = parseSkills(value).join(', ');
    if (skills !== (job.missing_skills || '')) onUpdate(job.id, { missing_skills: skills });
  };

  return (
    <SkillsPicker
      value={text}
      knownSkills={knownSkills}
      inputClassName="reason-input"
      placeholder="Missing skills, comma separated"
      title="Skills this job asked for that you don't have (comma separated)"
      onChange={(value, source) => {
        editing.current = true;
        setText(value);
        latest.current = value;
        clearTimeout(timer.current);
        if (source === 'pick') save(value);
        else timer.current = setTimeout(() => save(value), 800);
      }}
      onCommit={() => {
        clearTimeout(timer.current);
        save(latest.current);
        editing.current = false;
        onDone(job.id);
      }}
    />
  );
}

// Reason for "Not Moving Forward". Custom text is stored directly in
// rejection_reason; the select shows it as "Other" with the text box filled in.
// "Not Qualified" adds a third prompt for the missing skills. onDone fires
// once a reason is fully chosen (preset picked, or the custom text / missing
// skills committed) so a filtered view can stop holding the row on screen.
export function RejectionReason({ job, knownSkills, onUpdate, onDone }: any) {
  const stored = job.rejection_reason || '';
  const isPreset = stored !== 'Other' && REJECTION_REASONS.includes(stored);
  const selectValue = !stored ? '' : isPreset ? stored : 'Other';
  const [text, setText] = useState(selectValue === 'Other' && stored !== 'Other' ? stored : '');
  const timer = useRef<any>(null);
  const box = useRef<any>(null);

  useEffect(() => {
    if (document.activeElement !== box.current) {
      setText(stored && stored !== 'Other' && !REJECTION_REASONS.includes(stored) ? stored : '');
    }
  }, [job.id, stored]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const saveText = (value) => {
    const reason = value.trim() || 'Other';
    if (reason !== stored) onUpdate(job.id, { rejection_reason: reason });
  };

  const handleTextChange = (e) => {
    const value = e.target.value;
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveText(value), 800);
  };

  return (
    <div className="reason-wrap">
      <select
        className="reason-select"
        value={selectValue}
        onChange={e => {
          setText('');
          const value = e.target.value;
          onUpdate(job.id, { rejection_reason: value });
          if (value && value !== 'Other' && value !== 'Not Qualified') onDone(job.id);
        }}
        title="Why you're not moving forward"
      >
        <option value="">Why not?</option>
        {REJECTION_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
      </select>
      {selectValue === 'Other' && (
        <input
          ref={box}
          className="reason-input"
          list={CUSTOM_REASONS_LIST_ID}
          placeholder="Enter a reason..."
          value={text}
          onChange={handleTextChange}
          onBlur={() => {
            clearTimeout(timer.current);
            saveText(text);
            if (text.trim()) onDone(job.id);
          }}
        />
      )}
      {selectValue === 'Not Qualified' && (
        <MissingSkillsInput job={job} knownSkills={knownSkills} onUpdate={onUpdate} onDone={onDone} />
      )}
    </div>
  );
}

// What the candidate put in the application: the minimum salary they asked
// for (if the application asked) and anything about the process worth
// remembering in an interview. Shown under the status once a job is
// "Applied" — and kept on later statuses, since that's when it matters.
// `prompt` (set right after the status change) opens the editor; otherwise a
// compact summary is shown and clicking it opens the editor. Both fields
// autosave; Done closes the editor and fires onDone so a filtered view can
// stop holding the row on screen.
export function AppliedDetails({ job, prompt, onUpdate, onDone }: any) {
  const storedSalary = job.proposed_salary == null ? '' : String(job.proposed_salary);
  const storedNotes = job.application_notes || '';
  const [open, setOpen] = useState(prompt);
  const [salary, setSalary] = useState(storedSalary); // bare digits
  const [notes, setNotes] = useState(storedNotes);
  const latest = useRef({ salary: storedSalary, notes: storedNotes });
  const timer = useRef<any>(null);
  const wrap = useRef<any>(null);

  useEffect(() => { if (prompt) setOpen(true); }, [prompt]);

  // Sync external changes (edit form, MCP refresh) — but never while the
  // user is typing here, so in-flight keystrokes aren't clobbered.
  useEffect(() => {
    if (!wrap.current?.contains(document.activeElement)) {
      setSalary(storedSalary);
      setNotes(storedNotes);
      latest.current = { salary: storedSalary, notes: storedNotes };
    }
  }, [job.id, storedSalary, storedNotes]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const save = () => {
    const fields: any = {};
    const proposed = latest.current.salary === '' ? null : Number(latest.current.salary);
    if (proposed !== (job.proposed_salary ?? null)) fields.proposed_salary = proposed;
    if (latest.current.notes !== storedNotes) fields.application_notes = latest.current.notes;
    if (Object.keys(fields).length) onUpdate(job.id, fields);
  };
  const queueSave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 800);
  };
  const flush = () => {
    clearTimeout(timer.current);
    save();
  };

  if (!open) {
    const hasAny = job.proposed_salary != null || storedNotes;
    return (
      <button
        type="button"
        className="applied-summary"
        onClick={() => setOpen(true)}
        title={hasAny ? `${storedNotes || 'No application notes'}\n\nClick to edit` : 'Record the salary you asked for and notes about the application'}
      >
        {!hasAny && <span>+ Application details</span>}
        {job.proposed_salary != null && <span>Asked {formatDollars(job.proposed_salary)}</span>}
        {storedNotes && <span className="applied-notes-preview">📝 {storedNotes}</span>}
      </button>
    );
  }

  return (
    <div className="applied-wrap" ref={wrap}>
      <input
        className="reason-input"
        inputMode="numeric"
        placeholder="Proposed salary (if asked)"
        title="The minimum salary you specified in the application, if it asked"
        value={salary === '' ? '' : formatDollars(salary)}
        onChange={e => {
          const digits = e.target.value.replace(/[^0-9]/g, '');
          setSalary(digits);
          latest.current.salary = digits;
          queueSave();
        }}
        onBlur={flush}
      />
      <textarea
        className="reason-input applied-notes"
        placeholder="Application notes — anything worth remembering in an interview"
        title="Notes about the application process to remember later in an interview"
        value={notes}
        onChange={e => {
          setNotes(e.target.value);
          latest.current.notes = e.target.value;
          queueSave();
        }}
        onBlur={flush}
      />
      <button
        type="button"
        className="primary-btn applied-done-btn"
        onClick={() => {
          flush();
          setOpen(false);
          onDone(job.id);
        }}
      >
        Done
      </button>
    </div>
  );
}

// Who referred the candidate to this job, shown under the company name.
// Collapsed it reads "↪ Jane Doe" (or a hover-revealed "+ Referral" when
// empty); clicking opens a text box whose drop-down lists everyone who has
// referred the candidate to this company's jobs before. A new name is saved
// and remembered for the company. Saves on Enter or blur; Escape cancels.
export function ReferredBy({ job, referrals, onUpdate, prefix = '' }: any) {
  const stored = job.referred_by || '';
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(stored);
  const cancelled = useRef(false);

  useEffect(() => { if (!open) setText(stored); }, [job.id, stored, open]);

  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false;
    } else if (text.trim() !== stored) {
      onUpdate(job.id, { referred_by: text.trim() });
    }
    setOpen(false);
  };

  if (!open) {
    return (
      <button
        type="button"
        className={`referral-summary${stored ? '' : ' referral-empty'}`}
        onClick={() => setOpen(true)}
        title={stored ? `Referred by ${stored}\n\nClick to change` : 'Record who referred you to this job'}
      >
        {stored ? `↪ ${prefix}${stored}` : '+ Referral'}
      </button>
    );
  }

  const listId = `referrals-${job.id}`;
  return (
    <div className="referral-edit">
      <input
        autoFocus
        className="reason-input"
        list={listId}
        placeholder="Referred by…"
        title="Who referred you to this job (pick a past referral or type a name)"
        value={text}
        onChange={e => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur(); // commits via onBlur
          } else if (e.key === 'Escape') {
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
      />
      <datalist id={listId}>
        {referrals.map(n => <option key={n} value={n} />)}
      </datalist>
    </div>
  );
}

export const RECRUITER_HINT = "You're working with a recruiter on this job, so don't apply for it yourself";

// Marks a job a recruiter is handling, wherever the job is shown.
export function RecruiterTag({ job }: any) {
  return job.via_recruiter ? <span className="recruiter-tag" title={RECRUITER_HINT}>Via recruiter</span> : null;
}

// The table row's switch for the recruiter flag. Like the referral above it, the
// unset prompt only shows while the row is hovered or focused.
function RecruiterToggle({ job, onUpdate }: any) {
  const on = Boolean(job.via_recruiter);
  return (
    <button
      type="button"
      className={`referral-summary${on ? '' : ' referral-empty'}`}
      aria-pressed={on}
      onClick={() => onUpdate(job.id, { via_recruiter: !on })}
      title={on ? `${RECRUITER_HINT}\n\nClick to remove` : "Working with a recruiter on this job? Flag it so you don't apply for it yourself"}
    >
      {on ? <span className="recruiter-tag">Via recruiter</span> : '+ Recruiter'}
    </button>
  );
}

// What the posting says, in short: read-only, under the fit note.
export function JobSummary({ job }: any) {
  const expectations = (job.expectations || '').split('\n').filter(Boolean);
  return <>
    <p>{job.summary}</p>
    {expectations.length > 0 && <>
      <b>Expectations to note</b>
      <ul>{expectations.map(text => <li key={text}>{text}</li>)}</ul>
    </>}
  </>;
}

const DOC_LABELS = { resume: 'Resume', cover_letter: 'Cover letter' };
// DOC_KINDS lives in constants.js; re-exported so existing imports keep working.
export { DOC_KINDS };
const DOC_ACCEPT = '.docx,.pdf,.md,.txt,.html';

// A small popup menu anchored to a button. Returns the menu's position
// (null while closed), a toggle, and a close function; the caller renders
// the menu with style={menuPos} inside an element carrying wrapRef.
// Fixed positioning escapes the table wrapper's scroll clipping, which
// would otherwise cut the menu off on the last rows.
function usePopupMenu(wrapRef) {
  const [menuPos, setMenuPos] = useState<any>(null);
  const open = menuPos !== null;

  const toggle = () => {
    if (open) return setMenuPos(null);
    const r = wrapRef.current.getBoundingClientRect();
    // Open upward when there's no room below the button, and right-aligned
    // to it when there's no room to the right (the actions column sits at the
    // table's edge).
    // (clientWidth/Height exclude the scrollbars, which fixed positioning
    // also excludes; window.inner* would leave the menu short by that much.)
    const { clientWidth: vw, clientHeight: vh } = document.documentElement;
    const flip = r.bottom + 240 > vh; // with Delete's question showing
    const alignRight = r.left + 260 > vw;
    setMenuPos({
      ...(alignRight ? { right: vw - r.right } : { left: r.left }),
      ...(flip ? { bottom: vh - r.top + 4 } : { top: r.bottom + 4 })
    });
  };

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (!wrapRef.current?.contains(e.target)) setMenuPos(null);
    };
    const closeNow = () => setMenuPos(null);
    document.addEventListener('mousedown', close);
    // A fixed-position menu doesn't follow its button — close on any scroll
    // (capture catches the table wrapper's own scrolling) or resize.
    window.addEventListener('scroll', closeNow, true);
    window.addEventListener('resize', closeNow);
    return () => {
      document.removeEventListener('mousedown', close);
      window.removeEventListener('scroll', closeNow, true);
      window.removeEventListener('resize', closeNow);
    };
  }, [open, wrapRef]);

  return { menuPos, open, toggle, close: () => setMenuPos(null) };
}

// One document's control: clicking the name opens a small menu with Open
// (the file in its default app, e.g. Word for .docx), Download (a Save
// dialog), Upload replacement, and Delete. Both links are /api/document URLs
// that the main process never navigates to in place: will-navigate hands
// them to openLink, which opens the file with shell.openPath, or shows the
// Save dialog when the URL has download=1. Delete removes just this
// document, freeing ✨ to regenerate it.
function DocMenu({ job, kind, onUpload, onDelete }: any) {
  const wrapRef = useRef<any>(null);
  const fileInput = useRef<any>(null);
  const { menuPos, open, toggle, close: closeMenu } = usePopupMenu(wrapRef);
  const label = DOC_LABELS[kind] || kind;

  return (
    <span className="doc-menu-wrap" ref={wrapRef}>
      <button type="button" className="doc-menu-btn" onClick={toggle}>
        {label} <span className="multi-select-caret">▾</span>
      </button>
      {open && (
        <div className="doc-menu" style={menuPos}>
          <a className="doc-menu-item" href={documentUrl(job.id, kind)} onClick={closeMenu}>
            Open
          </a>
          <a className="doc-menu-item" href={documentUrl(job.id, kind, true)} onClick={closeMenu}>
            Download
          </a>
          <button
            type="button"
            className="doc-menu-item"
            onClick={() => {
              closeMenu();
              fileInput.current.value = ''; // re-selecting the same file still fires change
              fileInput.current.click();
            }}
          >
            Upload replacement…
          </button>
          <ConfirmButton
            className="doc-menu-item doc-menu-danger"
            ask={`Delete this ${label.toLowerCase()}? You can then generate a fresh one with ✨.`}
            yes="Delete"
            onConfirm={() => { closeMenu(); onDelete(job, kind); }}
          >
            Delete
          </ConfirmButton>
        </div>
      )}
      <input
        ref={fileInput}
        type="file"
        hidden
        accept={DOC_ACCEPT}
        onChange={e => {
          const file = e.target.files![0];
          if (file) onUpload(job, kind, file);
        }}
      />
    </span>
  );
}

// The 📎 action: attach your own resume or cover letter to a job instead of
// having Claude generate it. Opens a menu with one entry per document kind;
// a kind the job already has is offered as a replacement, so this is also a
// second route to "Upload replacement…" in that document's menu.
export function UploadDocButton({ label, job, docKinds, disabled, onUpload }: any) {
  const wrapRef = useRef<any>(null);
  const inputs = useRef({});
  const { menuPos, open, toggle, close: closeMenu } = usePopupMenu(wrapRef);

  return (
    <span className="doc-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="edit-btn"
        title="Upload your own resume or cover letter for this job"
        disabled={disabled}
        onClick={toggle}
      >
        {label || '📎'}
      </button>
      {open && (
        <div className="doc-menu" style={menuPos}>
          {DOC_KINDS.map(kind => (
            <button
              key={kind}
              type="button"
              className="doc-menu-item"
              onClick={() => {
                closeMenu();
                const input = inputs.current[kind];
                input.value = ''; // re-selecting the same file still fires change
                input.click();
              }}
            >
              {docKinds.includes(kind) ? 'Replace' : 'Upload'} {DOC_LABELS[kind].toLowerCase()}…
            </button>
          ))}
        </div>
      )}
      {DOC_KINDS.map(kind => (
        <input
          key={kind}
          ref={el => { inputs.current[kind] = el; }}
          type="file"
          hidden
          accept={DOC_ACCEPT}
          onChange={e => {
            const file = e.target.files![0];
            if (file) onUpload(job, kind, file);
          }}
        />
      ))}
    </span>
  );
}

// A menu per generated document once any exist for a job.
export function DocLinks({ job, onUpload, onDelete }: any) {
  const kinds = (job.doc_kinds || '').split(',').filter(Boolean)
    .sort((a, b) => DOC_KINDS.indexOf(a) - DOC_KINDS.indexOf(b));
  if (!kinds.length) return null;
  return (
    <div className="doc-links">
      {kinds.map(kind => (
        <DocMenu key={kind} job={job} kind={kind} onUpload={onUpload} onDelete={onDelete} />
      ))}
    </div>
  );
}

// On wide screens each job renders as two rows: the note gets a full-width
// cell below Company → Status (Found/Title/Actions span both rows), so it has
// room to breathe. Narrow screens keep the single-row layout with a Note column.
function useWideLayout() {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE_LAYOUT_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE_LAYOUT_QUERY);
    const onChange = e => setWide(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return wide;
}

const WIDE_LAYOUT_QUERY = '(min-width: 1100px)';

export function StatusPicker({ job, onUpdate, onStatusFocus, onStatusBlur }: any) {
  // The status picked in the drop-down until its save comes back. Arrow keys
  // save every status they pass through; without this, an earlier save's
  // response would snap the drop-down back mid-way.
  const [pendingStatus, setPendingStatus] = useState<any>(null);
  useEffect(() => {
    if (pendingStatus === job.status) setPendingStatus(null);
  }, [job.status, pendingStatus]);
  const color = STATUS_COLORS[job.status] || '#6b7280';
  return (
    <select
      className="status-select" aria-label="Job status"
      style={{ borderColor: color, color }}
      value={pendingStatus ?? job.status}
      onChange={e => {
        setPendingStatus(e.target.value);
        onUpdate(job.id, { status: e.target.value }).then(saved => {
          if (!saved) setPendingStatus(null);
        });
      }}
      onFocus={() => onStatusFocus(job.id)}
      onBlur={() => onStatusBlur(job.id)}
    >
      {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
    </select>
  );
}

function JobRow({ job, selected, onToggleSelect, logo, wide, isAdmin, knownSkills, referrals, promptOpen, onUpdate, onPromptDone, onStatusFocus, onStatusBlur, onDelete, onEdit, onOpenCompany, onOpenInterviews, onGenerate, onUploadDocument, onDeleteDocuments, generating, companyNotInterested, companyFavorite, applyRow }: any) {
  const showApplied = job.status === 'Applied' || job.proposed_salary != null || Boolean(job.application_notes);
  // The Interviews page is offered while interviewing, and stays reachable
  // afterwards (Offer, Not Moving Forward, …) once interviews were recorded.
  const showInterviews = job.status === 'Interviewing' || job.interview_count > 0;
  // Days an "Applied" job has gone without a status change, once that's long
  // enough to suggest the application has gone quiet.
  const appliedDays = job.status === 'Applied' && job.status_changed_at
    ? Math.floor((Date.now() - Date.parse(job.status_changed_at)) / 86_400_000)
    : 0;
  const staleApplied = appliedDays >= STALE_APPLIED_DAYS;
  const salaryFlagged = job.salary_confidence === 'flag';
  const salaryRange = formatSalaryRange(job);
  const span = wide ? 2 : undefined;
  const docKinds = (job.doc_kinds || '').split(',').filter(Boolean);
  const missingDocs = DOC_KINDS.filter(k => !docKinds.includes(k));

  const mainRow = (
    <tr className={wide ? 'main-row' : undefined}>
      <td className="cell-id" rowSpan={span}>
        <label className="cell-select" title={canSelect(job) ? undefined : RECRUITER_HINT}><input type="checkbox" checked={selected && canSelect(job)} disabled={!canSelect(job)} onChange={() => onToggleSelect(job.id)}
          aria-label={`Select ${job.title} at ${job.company}`} />{job.id}</label>
      </td>
      <td className="cell-date" rowSpan={span}>
        {job.date_found}
        {isRecentlyAdded(job) && <><br /><span className="just-added" title={addedTitle(job)}>Just added</span></>}
        {applyTag(applyRow) && <><br /><ApplyTag row={applyRow} /></>}
      </td>
      <td className="cell-title" rowSpan={span}>
        <a href={jobHref(job.url)} target="_blank" rel="noopener noreferrer">{job.title}</a>
        {job.fit && <div className="fit">{job.fit}</div>}
        {job.summary && <div className="fit job-summary"><JobSummary job={job} /></div>}
        <DocLinks job={job} onUpload={onUploadDocument} onDelete={onDeleteDocuments} />
      </td>
      <td>
        <CompanyMark name={job.company} logo={logo} />
        <button className="company-link" onClick={() => onOpenCompany(job.company)} title="Open company page">
          {job.company}
        </button>
        {companyFavorite && <span className="fav-badge" title="Favorite company — its jobs are listed first">★</span>}
        {companyNotInterested && <span className="ni-badge" title="Company marked Not Interested">🚫</span>}
        <ReferredBy job={job} referrals={referrals} onUpdate={onUpdate} prefix="Referred by " />
        <RecruiterToggle job={job} onUpdate={onUpdate} />
      </td>
      <td>{job.category}</td>
      <td>
        {isAdmin ? (
          <select
            className="level-select"
            value={job.level || ''}
            onChange={e => onUpdate(job.id, { level: e.target.value })}
            title="Seniority level (auto-classified from the title; change if wrong)"
          >
            {job.level && !LEVELS.includes(job.level) && <option value={job.level}>{job.level}</option>}
            {!job.level && <option value="">—</option>}
            {LEVELS.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
        ) : (job.level || '—')}
      </td>
      <td>
        <span title={salaryRange && job.salary && job.salary !== salaryRange ? `As listed: ${job.salary}` : undefined}>
          {salaryRange ?? job.salary}
        </span>
        {salaryFlagged && <span className="flag-badge" title="Salary not disclosed / inferred">?</span>}
      </td>
      <td>
        <StatusPicker job={job} onUpdate={onUpdate} onStatusFocus={onStatusFocus} onStatusBlur={onStatusBlur} />
        {job.email_kind && <div><EmailTag job={job} /></div>}
        {staleApplied && (
          <button
            type="button"
            className="stale-applied"
            onClick={() => onUpdate(job.id, { status: 'No Response' })}
            title='Mark this application "No Response"'
          >
            No reply in {appliedDays}d — mark No Response?
          </button>
        )}
        {job.status === 'Not Moving Forward' && <RejectionReason job={job} knownSkills={knownSkills} onUpdate={onUpdate} onDone={onPromptDone} />}
        {showApplied && <AppliedDetails job={job} prompt={promptOpen && job.status === 'Applied'} onUpdate={onUpdate} onDone={onPromptDone} />}
        {showInterviews && (
          <button
            type="button"
            className="interviews-link"
            onClick={() => onOpenInterviews(job)}
            title="Open the Interviews page — prep notes, attendees, and the questions to ask"
          >
            🎤 {job.interview_count ? `${job.interview_count} interview${job.interview_count === 1 ? '' : 's'}` : 'Interviews'}
          </button>
        )}
      </td>
      {!wide && (
        <td>
          <NoteInput
            job={job}
            field={isAdmin ? 'note' : 'user_note'}
            placeholder={isAdmin ? 'Add a note...' : 'Add your note...'}
            onUpdate={onUpdate}
          />
        </td>
      )}
      <td className="cell-actions" rowSpan={span}>
        <button
          className={`edit-btn gen-btn ${generating ? 'busy' : ''}`}
          title={generating
            ? 'Generating documents… (this takes a few minutes)'
            : missingDocs.length === 0
              ? "This job already has both documents — delete one from its menu to regenerate it"
              : missingDocs.length === 2
                ? 'Generate a tailored resume & cover letter with Claude'
                : `Generate the missing ${DOC_LABELS[missingDocs[0]].toLowerCase()} with Claude`}
          disabled={generating || missingDocs.length === 0}
          onClick={() => onGenerate(job)}
        >
          {generating ? '⏳' : '✨'}
        </button>
        <UploadDocButton job={job} docKinds={docKinds} disabled={generating} onUpload={onUploadDocument} />
        {isAdmin && (
          <button
            className="edit-btn"
            title="Edit this job"
            onClick={() => onEdit(job)}
          >
            ✎
          </button>
        )}
        {isAdmin && (
          <ConfirmButton className="delete-btn" title="Delete this job" ask="Delete this job?" yes="Delete" onConfirm={() => onDelete(job.id)}>
            ✕
          </ConfirmButton>
        )}
      </td>
    </tr>
  );

  if (!wide) return mainRow;

  return (
    <React.Fragment>
      {mainRow}
      <tr className="note-row">
        <td colSpan={5}>
          <div className="note-pair">
            <div className="note-block">
              <div className="note-label">{isAdmin ? 'Notes' : 'Admin notes'}</div>
              {isAdmin
                ? <NoteInput job={job} field="note" onUpdate={onUpdate} />
                : <ReadOnlyNote text={job.note} />}
            </div>
            <div className="note-block">
              <div className="note-label">{isAdmin ? 'Candidate notes' : 'My notes'}</div>
              <NoteInput
                job={job}
                field="user_note"
                placeholder={isAdmin ? 'Add a candidate note...' : 'Add your note...'}
                onUpdate={onUpdate}
              />
            </div>
          </div>
        </td>
      </tr>
    </React.Fragment>
  );
}

function SortableHeader({ label, sortKey, sort, onSort, width }: any) {
  const active = sort.key === sortKey;
  const arrow = active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : '';
  return (
    <th style={{ width }} className="sortable" onClick={() => onSort(sortKey)} title={`Sort by ${label}`}>
      {label}{arrow}
    </th>
  );
}

// promptIds: jobs whose status was just changed here and whose follow-up
// prompt (rejection reason, application details) hasn't been completed yet.
// companyReferrals: company name -> names of past referrers, for the
// Referred-by drop-down.
export default function JobTable({ selectedIds = new Set(), onToggleSelect = () => {}, jobs, logos, sort, onSort, knownSkills = [], promptIds = new Set(), onUpdate, onPromptDone, onStatusFocus = () => {}, onStatusBlur = () => {}, onDelete, onEdit, onOpenCompany, onOpenInterviews, onGenerate, generateForm, onUploadDocument, onDeleteDocuments, generatingIds, flaggedCompanies, favoriteCompanies, companyReferrals = new Map(), applyRows = new Map(), isAdmin = true }: any) {
  const wide = useWideLayout();
  if (!jobs.length) {
    return <div className="empty-state">No jobs match the current filters.</div>;
  }
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <SortableHeader label="#" sortKey="id" sort={sort} onSort={onSort} width="4%" />
            <SortableHeader label="Found" sortKey="date_found" sort={sort} onSort={onSort} width="7%" />
            <SortableHeader label="Title" sortKey="title" sort={sort} onSort={onSort} width={wide ? '23%' : '20%'} />
            <SortableHeader label="Company" sortKey="company" sort={sort} onSort={onSort} width={wide ? '13%' : '11%'} />
            <SortableHeader label="Category" sortKey="category" sort={sort} onSort={onSort} width={wide ? '12%' : '11%'} />
            <SortableHeader label="Level" sortKey="level" sort={sort} onSort={onSort} width="9%" />
            <SortableHeader label="Salary" sortKey="salary" sort={sort} onSort={onSort} width={wide ? '12%' : '11%'} />
            <SortableHeader label="Status" sortKey="status" sort={sort} onSort={onSort} width={wide ? '13%' : '10%'} />
            {!wide && <th style={{ width: '10%' }}>Note</th>}
            <th style={{ width: '7%' }}></th>
          </tr>
        </thead>
        <tbody>
          {jobs.map(job => (
            <React.Fragment key={job.id}>
            <JobRow
              job={job}
              selected={selectedIds.has(job.id)}
              onToggleSelect={onToggleSelect}
              logo={logos?.get(job.company)}
              wide={wide}
              isAdmin={isAdmin}
              knownSkills={knownSkills}
              referrals={companyReferrals.get(job.company) || []}
              promptOpen={promptIds.has(job.id)}
              onUpdate={onUpdate}
              onPromptDone={onPromptDone}
              onStatusFocus={onStatusFocus}
              onStatusBlur={onStatusBlur}
              onDelete={onDelete}
              onEdit={onEdit}
              onOpenCompany={onOpenCompany}
              onOpenInterviews={onOpenInterviews}
              onGenerate={onGenerate}
              onUploadDocument={onUploadDocument}
              onDeleteDocuments={onDeleteDocuments}
              generating={generatingIds.has(job.id)}
              applyRow={applyRows.get(job.id)}
              companyNotInterested={flaggedCompanies.has(job.company)}
              companyFavorite={favoriteCompanies.has(job.company)}
            />
            {generateForm?.jobId === job.id && <tr className="form-row"><td colSpan={wide ? 9 : 10}>{generateForm.form}</td></tr>}
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
