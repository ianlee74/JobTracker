import React, { useEffect, useRef, useState } from 'react';
import { ASSISTANT_WIDTH, asksAbout, assistantBusy, assistantMax, assistantStatus, canInterview, clampAssistant, draftText, inProcess, lengthText, questionAnswer, resumeLabel, unfinished } from './bulk';
import { SignInCard } from './ClaudeSignIn';
import Icon from './Icon';
import ReportForm from './ReportForm';
import { dollars, rangeText, salaryAmounts, salaryProblems } from '../shared/salary';
import { renderMarkdown } from './markdown';
import ConfirmButton, { InlineConfirm } from './InlineConfirm';

// The assistant's panel: the conversation with Claude, the questions and permissions it waits on,
// and the applications waiting for the person. Its state lives in the main process
// (main/assistant-session.ts); this only draws it and sends answers back.
export default function Assistant({ state, queue, onCall, onStart, stopped, onReview, canReview, onHide, onSelect, width, onWidth }: any) {
  const [text, setText] = useState('');
  const [clearing, setClearing] = useState(false); // asked to clear while Claude is busy or applications are in process
  const log = useRef<any>(null);
  const atEnd = useRef(true);
  const running = Boolean(state && state.status !== 'stopped');
  const paused = Boolean(state?.paused); // JobTracker was closed: the next message or answer carries on
  const pending = state?.pending ?? [];
  // Follow the conversation, unless the person has scrolled up to read.
  useEffect(() => {
    if (atEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [state, queue]);

  const send = () => {
    const message = text.trim();
    if (!message) return;
    atEnd.current = true;
    setText('');
    if (running) onCall('reply', { text: message });
    else onStart(message);
  };
  const left = unfinished(queue);
  const started = inProcess(queue);
  useEffect(() => { if (!started.length) setClearing(false); }, [started.length]);
  const clear = () => {
    if (started.length) return setClearing(true);
    const busy = ['starting', 'working'].includes(state.status) || pending.length > 0;
    if (busy) setClearing(true);
    else onCall('clear');
  };

  return <aside className="assistant" aria-label="Assistant">
    <Resizer width={width} onWidth={onWidth} />
    <header>
      <Icon name="assistant" size={18} /><strong>Assistant</strong>
      <span className="assistant-status" role="status">{assistantStatus(state)}</span>
      {state && <button type="button" className="link-btn" title="Clear this session and start fresh" onClick={clear}>Clear</button>}
      <button type="button" className="icon-btn" aria-label="Hide assistant" title="Hide (it keeps working)" onClick={onHide}><Icon name="close" size={16} /></button>
    </header>

    <div className="assistant-log" ref={log} onScroll={e => {
      const el = e.currentTarget;
      atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    }}>
      {!state?.items?.length && <p className="settings-hint">{'Tick jobs in the jobs list and choose Start applying. Once their documents are ready, Claude fills in the applications in Chrome and asks its questions here.'}
        {left.length > 0 && ' ' + left.map(q => '#' + q.job_id).join(', ') + (left.length === 1 ? ' is' : ' are') + ' left from before.'}</p>}
      {state?.items?.map(item => <Message key={item.id} item={item} />)}
      {assistantBusy(state) && <Sniffing />}
    </div>

    {clearing && !started.length && <InlineConfirm className="assistant-ask" ask="Clear this session? Claude stops what it is doing, and questions you haven't answered are dropped."
      yes="Clear" no="Keep working" onNo={() => setClearing(false)} onYes={() => { setClearing(false); onCall('clear'); }} />}

    {clearing && started.length > 0 && <ClearCard started={started} submitting={state?.submitting ?? []} onKeep={() => setClearing(false)}
      onCancel={() => { setClearing(false); onCall('clear', { cancel: started.map(q => q.job_id) }); }} />}

    {state?.signIn && <SignInCard now={state.signIn} />}

    {!pending.length && <Waiting state={state} queue={queue} running={running} onCall={onCall} onStart={onStart} onSelect={onSelect} />}

    {pending.length > 0 && <div className="assistant-asks">
      {pending.map(p => p.kind === 'question'
        ? <Question key={p.id} ask={p} onAnswer={(text, exact) => onCall('answer', { id: p.id, text, exact })} onInterview={args => onCall('interview', { id: p.id, ...args })} />
        : p.answers ? <SaveAnswers key={p.id} ask={p} onKeep={answers => onCall('answers', { id: p.id, answers })} onAnswer={(allow, answers) => onCall('answer', { id: p.id, allow, answers })} />
        : p.report ? <div key={p.id} className="assistant-ask" role="group" aria-label={p.title}>
          <strong>{p.title}</strong>
          <ReportForm initial={p.report} cancelLabel={p.denyLabel} onKeep={report => onCall('report', { id: p.id, report })}
            onSent={(sent, report) => onCall('report', { id: p.id, report, sent })} onCancel={() => onCall('answer', { id: p.id, allow: false })} />
        </div>
        : <Approval key={p.id} ask={p} onAnswer={allow => onCall('answer', { id: p.id, allow })} />)}
      <Waiting state={state} queue={queue.filter(q => !asksAbout(pending, q.job_id))} running={running} onCall={onCall} onStart={onStart} onSelect={onSelect} />
    </div>}

    <form onSubmit={e => { e.preventDefault(); send(); }}>
      {(!running || stopped) && left.length > 0 && <button type="button" className="clear-btn" onClick={() => onStart()}>{resumeLabel(left)}</button>}
      <textarea rows={2} value={text} aria-label="Message to the assistant" placeholder={pending.length ? 'Or tell Claude something else' : paused ? 'Message Claude to carry on' : 'Message Claude'}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="assistant-send">
        {canReview && <button type="button" className="link-btn assistant-review" title="Claude looks for questions to merge, reword or drop, and asks you before it changes anything" onClick={onReview}>Review my standard answers</button>}
        {state?.status === 'working' && <button type="button" className="clear-btn" onClick={() => onCall('stop')}>Stop</button>}
        <button type="submit" className="primary-btn" disabled={!text.trim() || state?.status === 'starting'}>Send</button>
      </div>
    </form>
  </aside>;
}

// Why the session can't be cleared yet: applications Claude has started. The person finishes them or gives them up.
function ClearCard({ started, submitting, onKeep, onCancel }: any) {
  const many = started.length > 1;
  return <div className="assistant-ask assistant-warn" role="alertdialog" aria-label="Applications in process">
    <strong>{many ? `${started.length} applications are` : 'An application is'} still in process</strong>
    <ul className="assistant-started">{started.map(q => <li key={q.job_id}>#{q.job_id} · {q.title} at {q.company}</li>)}</ul>
    <p>{submitting.length
      ? `Claude is submitting ${submitting.map(id => '#' + id).join(', ')} right now. Wait until it is done, or press Stop first.`
      : `Finish ${many ? 'them' : 'it'} before you clear the session, or cancel ${many ? 'them' : 'it'}. Cancelling takes ${many ? 'the jobs' : 'the job'} off the queue; forms open in Chrome stay open, but Claude can no longer work on them.`}</p>
    <div className="bulk-actions">
      <button type="button" className="primary-btn" onClick={onKeep}>Keep working</button>
      <button type="button" className="clear-btn" disabled={submitting.length > 0} onClick={onCancel}>{many ? `Cancel ${started.length} applications` : 'Cancel it'} and clear</button>
    </div>
  </div>;
}

// Shown below the last message while Claude is busy: paw prints and a phrase that changes. Hidden
// from screen readers, which hear the status in the panel's header.
const SNIFFING = ['Sniffing…', 'On the trail…', 'Following the scent…', 'Nose to the ground…', 'Digging in…'];
function Sniffing() {
  const [phrase, setPhrase] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setPhrase(n => (n + 1) % SNIFFING.length), 4000);
    return () => clearInterval(timer);
  }, []);
  return <div className="assistant-busy" aria-hidden="true">
    {[0, 1, 2, 3].map(i => <svg key={i} viewBox="0 0 24 24">
      <g transform="rotate(90 12 12)">
        <ellipse cx="12" cy="16" rx="5.5" ry="4.8" />
        <ellipse cx="4.5" cy="10.5" rx="2.2" ry="3" /><ellipse cx="9.2" cy="6" rx="2.2" ry="3.1" />
        <ellipse cx="14.8" cy="6" rx="2.2" ry="3.1" /><ellipse cx="19.5" cy="10.5" rx="2.2" ry="3" />
      </g>
    </svg>)}
    <span>{SNIFFING[phrase]}</span>
  </div>;
}

// The panel's left edge: drag it, use the arrow keys, or double-click for the standard width.
function Resizer({ width, onWidth }: any) {
  const [dragging, setDragging] = useState(false);
  const set = w => onWidth(clampAssistant(w, window.innerWidth));
  const now = clampAssistant(width, window.innerWidth);
  return <div className={'assistant-resize' + (dragging ? ' dragging' : '')} role="separator" aria-orientation="vertical" tabIndex={0}
    aria-label="Assistant width" aria-valuenow={now} aria-valuemin={ASSISTANT_WIDTH.min} aria-valuemax={assistantMax(window.innerWidth)}
    title="Drag to change the width. Double-click for the standard width."
    onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); }}
    onPointerMove={e => { if (dragging) set(window.innerWidth - e.clientX); }}
    onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}
    onDoubleClick={() => set(ASSISTANT_WIDTH.standard)}
    onKeyDown={e => {
      const step = { ArrowLeft: 20, ArrowRight: -20 }[e.key];
      if (step) { e.preventDefault(); set(now + step); }
    }} />;
}

function Message({ item }: any) {
  // renderMarkdown escapes the text before adding markup.
  if (item.kind === 'assistant') return <div className="assistant-msg" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.text) }} />;
  return <p className={'assistant-' + item.kind}>{item.text}</p>;
}

// Applications that wait for the person: ones to submit, and ones Claude couldn't finish.
function Waiting({ state, queue, running, onCall, onStart, onSelect }: any) {
  const rows = queue.filter(q => q.status === 'ready' || q.status === 'needs_you');
  if (!rows.length) return null;
  // Whether Claude has this job's filled-in form in a tab it can still see, also after a restart.
  const hasForm = q => (running || state?.paused) && state.ready.includes(q.job_id);
  const retry = q => {
    const message = `Carry on with #${q.job_id} (${q.company}): take it with next_application and its job_id. I have not submitted it. If its form is still open in your tabs, finish it there. Ask me for what is missing.`;
    onStart(message);
  };
  return <ul className="assistant-waiting" aria-label="Applications waiting for you">
    {rows.map(q => <li key={q.job_id}>
      <button type="button" className="link-btn" onClick={() => onSelect(q.job_id)}>#{q.job_id} · {q.title} at {q.company}</button>
      <span className="queue-status">{q.status === 'ready' ? 'Ready to submit in Chrome' : 'Needs you'}</span>
      {q.proposed_salary != null && <SalaryEntered row={q} />}
      {q.note && <details><summary>{q.note}</summary></details>}
      <span className="assistant-row-actions">
        {q.status === 'ready' && hasForm(q) && <button type="button" className="primary-btn" disabled={state.submitting.includes(q.job_id)}
          title="Claude presses Submit on this form, checks that the site received it, and records it as Applied" onClick={() => onCall('submit', { jobId: q.job_id })}>
          {state.submitting.includes(q.job_id) ? 'Submitting…' : 'Approve and submit'}</button>}
        <button type="button" className="clear-btn" title="Record it as Applied" onClick={() => onCall('submitted', { jobId: q.job_id })}>I submitted it</button>
        {(q.status === 'needs_you' || !running || !hasForm(q)) && <button type="button" className="clear-btn" title="Claude takes this job up again and asks for what is missing" onClick={() => retry(q)}>Carry on with it</button>}
      </span>
    </li>)}
  </ul>;
}

function SalaryEntered({ row }: any) {
  const range = { min: row.salary_min, max: row.salary_max };
  const problems = salaryProblems([row.proposed_salary], [range]);
  return <span className={'assistant-salary' + (problems.length ? ' outside' : '')}>
    Salary entered: {dollars(row.proposed_salary)}{problems.length ? `. ${problems[0]}` : rangeText(range) && ` (posted: ${rangeText(range)})`}
  </span>;
}

function Approval({ ask, onAnswer }: any) {
  return <div className={'assistant-ask' + (ask.warning ? ' assistant-warn' : '')} role={ask.warning ? 'alertdialog' : 'group'} aria-label={ask.title}>
    <strong>{ask.title}</strong>
    {ask.detail && <pre>{ask.detail}</pre>}
    <div className="bulk-actions">
      <button type="button" className="primary-btn" onClick={() => onAnswer(true)}>{ask.allowLabel}</button>
      <button type="button" className="clear-btn" onClick={() => onAnswer(false)}>{ask.denyLabel ?? "Don't allow"}</button>
    </div>
  </div>;
}

// The new answers Claude wants to add to the standard answers: the person ticks the ones to keep and
// can reword each, such as to take one employer's name out. Kept in the main process on every tick
// and on leaving a box, since hiding the panel removes this from the page.
function SaveAnswers({ ask, onKeep, onAnswer }: any) {
  const [rows, setRows] = useState<any[]>(ask.answers);
  const change = (i, now) => rows.map((r, n) => (n === i ? { ...r, ...now } : r));
  const tick = next => { setRows(next); onKeep(next); };
  const count = rows.filter(r => r.keep && r.answer.trim()).length;
  const all = rows.every(r => r.keep);
  return <form className="assistant-ask assistant-answers" onSubmit={e => { e.preventDefault(); if (count) onAnswer(true, rows); }}>
    <fieldset>
      <legend>{ask.title}</legend>
      <small>Tick the ones to keep. You can reword an answer so it fits any application; this doesn't change forms already filled in.</small>
      {rows.length > 1 && <button type="button" className="link-btn" onClick={() => tick(rows.map(r => ({ ...r, keep: !all })))}>{all ? 'Untick all' : 'Tick all'}</button>}
      {rows.map((r, i) => <div key={i} className="assistant-save">
        <label>
          <input type="checkbox" checked={r.keep} onChange={() => tick(change(i, { keep: !r.keep }))} />
          <span><b>{r.question}</b>{r.section && <small>{r.section}</small>}
            {r.replaces && <small>Replaces: {r.replaces.question} → {r.replaces.answer ?? '(not found)'}</small>}</span>
        </label>
        <textarea rows={1} aria-label={`Answer to save for: ${r.question}`} value={r.answer} disabled={!r.keep}
          onChange={e => setRows(change(i, { answer: e.target.value }))} onBlur={() => onKeep(rows)} />
      </div>)}
    </fieldset>
    <div className="bulk-actions">
      <button type="submit" className="primary-btn" disabled={!count}>{rows.length > 1 ? `Save ${count} of ${rows.length}` : ask.allowLabel}</button>
      <button type="button" className="clear-btn" onClick={() => onAnswer(false)}>{ask.denyLabel}</button>
    </div>
  </form>;
}

function Question({ ask, onAnswer, onInterview }: any) {
  const [picked, setPicked] = useState<string[]>([]);
  const [own, setOwn] = useState('');
  const [interviewing, setInterviewing] = useState(Boolean(ask.interview));
  const q = ask.question;
  const pick = label => {
    if (q.multiSelect) return setPicked(now => (now.includes(label) ? now.filter(l => l !== label) : [...now, label]));
    setPicked([label]);
    setOwn('');
  };
  const answer = questionAnswer(picked, own);
  const range = ask.salary && rangeText(ask.salary);
  const problems = ask.salary ? salaryProblems(salaryAmounts(answer), [ask.salary]) : [];
  if (interviewing) return <Interview ask={ask} onSend={onInterview} onUse={text => onAnswer(text, true)} onBack={() => { setInterviewing(false); onInterview({ leave: true }); }} />;
  const iv = ask.interview;
  // The person's version of one draft is kept, so only going over to another one loses anything.
  const replaces = label => Boolean(iv?.draft && iv.from?.label !== label && iv.draft.text !== iv.from?.text);
  const customize = (label, text) => {
    setInterviewing(true);
    onInterview({ from: { label, text } });
  };
  return <form className="assistant-ask" onSubmit={e => { e.preventDefault(); if (answer) onAnswer(answer); }}>
    <fieldset>
      <legend>{q.question}</legend>
      {ask.salary && <p className="assistant-range">{range ? <>Posted range: <b>{range}</b></> : "JobTracker knows no posted range for this job, so it can't check the amount."}</p>}
      {(q.options ?? []).map(o => {
        const draft = draftText(ask, o);
        return <div key={o.label} className="assistant-option">
          <label>
            <input type={q.multiSelect ? 'checkbox' : 'radio'} name={ask.id} checked={picked.includes(o.label)} onChange={() => pick(o.label)} />
            <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}{o.preview && <pre>{o.preview}</pre>}</span>
          </label>
          {draft && <ConfirmButton className="link-btn" disabled={iv?.busy} when={replaces(o.label)}
            ask="Start from this draft instead? It replaces the answer you were working on." yes="Start from this" no="Keep mine" aria-label={`Customize ${o.label}`}
            title="Edit this draft yourself, or tell Claude what to change" onConfirm={() => customize(o.label, draft)}>Customize</ConfirmButton>}
        </div>;
      })}
      <textarea rows={2} aria-label={`Your own answer to: ${q.question}`} placeholder="Your own answer" value={own} onChange={e => {
        setOwn(e.target.value);
        if (!q.multiSelect && e.target.value) setPicked([]);
      }} />
    </fieldset>
    {problems.length > 0 && <div className="assistant-warn" role="alert"><strong>Outside the posted range</strong>{problems.map(p => <p key={p}>{p}</p>)}</div>}
    <div className="bulk-actions">
      <button type="submit" className="primary-btn" disabled={!answer}>{problems.length ? 'Use it anyway' : 'Answer'}</button>
      {canInterview(ask) && <button type="button" className="clear-btn" title={iv?.from ? 'Your version of the draft is kept' : 'Claude asks you about it, then drafts the answer from what you say'}
        onClick={() => { setInterviewing(true); onInterview({}); }}>{iv?.from ? 'Back to your draft' : iv ? 'Back to the interview' : 'Interview me'}</button>}
      <button type="button" className="link-btn" title="Leave this one blank" onClick={() => onAnswer('')}>Skip</button>
    </div>
  </form>;
}

// The interview about one question: Claude's questions and the person's replies, then a draft to
// edit and approve. What is being typed is kept in the main process on leaving a box, since hiding
// the panel removes this from the page.
function Interview({ ask, onSend, onUse, onBack }: any) {
  const iv = ask.interview ?? { turns: [], typed: '', busy: true, error: '' };
  const version = iv.draft?.version;
  const [typed, setTyped] = useState(iv.typed);
  const [draft, setDraft] = useState(iv.draft?.text ?? '');
  const end = useRef<any>(null);
  // Only a new draft from Claude, or another suggestion, replaces the text in the box.
  useEffect(() => { setDraft(iv.draft?.text ?? ''); }, [version, iv.from?.label]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [iv.turns.length, version, iv.busy]);

  const edited = version ? { draft, version } : {};
  const send = (write = false) => {
    onSend({ ...edited, text: typed, write });
    setTyped('');
  };
  const canSend = !iv.busy && Boolean(typed.trim());
  const said = iv.turns.some(t => t.who === 'person');

  return <form className="assistant-ask assistant-interview" aria-label={`${iv.from ? 'Draft for' : 'Interview about'}: ${ask.question.question}`} onSubmit={e => { e.preventDefault(); if (canSend) send(); }}>
    <strong>{ask.question.question}</strong>
    {iv.turns.map((t, i) => <p key={i} className={t.who === 'person' ? 'assistant-user' : 'assistant-asked'}>{t.text}</p>)}
    {version && <label className="assistant-draft">
      <span><b>Your answer</b> <small>Change anything you like. It goes on the form exactly as it is here.</small></span>
      <textarea rows={9} value={draft} readOnly={iv.busy} onChange={e => setDraft(e.target.value)} onBlur={() => onSend({ save: true, ...edited })} />
      <small>{lengthText(draft)}</small>
    </label>}
    {version && iv.draft.note && <p className="assistant-note">{iv.draft.note}</p>}
    {iv.busy && <p className="assistant-note" role="status">{version ? 'Rewriting…' : iv.write ? 'Writing the answer…' : 'Thinking…'}</p>}
    {iv.error && <div className="assistant-error" role="alert">{iv.error} <button type="button" className="link-btn" onClick={() => onSend({ ...edited })}>Try again</button></div>}
    {version && <div className="bulk-actions">
      <button type="button" className="primary-btn" disabled={iv.busy || !draft.trim()} onClick={() => onUse(draft)}>Use this answer</button>
    </div>}
    <textarea rows={version ? 2 : 5} value={typed} aria-label={version ? 'What should change' : 'Your reply'}
      placeholder={version ? 'Or say what should change' : 'Tell it in your own words; rough is fine'}
      onChange={e => setTyped(e.target.value)} onBlur={() => onSend({ save: true, text: typed })}
      onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && canSend) { e.preventDefault(); send(); } }} />
    <div className="bulk-actions" ref={end}>
      <button type="submit" className={version ? 'clear-btn' : 'primary-btn'} disabled={!canSend} title="Ctrl+Enter">{version ? 'Ask for changes' : 'Reply'}</button>
      {!version && (said || typed.trim()) && <button type="button" className="clear-btn" disabled={iv.busy} title="Stop asking and write the answer from what you've said" onClick={() => send(true)}>Write it now</button>}
      <button type="button" className="link-btn" title={iv.from ? 'Your changes are kept' : 'The interview is kept'} onClick={onBack}>Back to the choices</button>
    </div>
  </form>;
}
