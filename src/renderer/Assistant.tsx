import React, { useEffect, useRef, useState } from 'react';
import { assistantStatus, questionAnswers, questionsAnswered } from './bulk';
import Icon from './Icon';
import { renderMarkdown } from './markdown';

// The assistant's panel: the conversation with Claude, the questions and permissions it waits on,
// and the applications waiting for the person. Its state lives in the main process
// (main/assistant-session.ts); this only draws it and sends answers back.
export default function Assistant({ state, queue, onCall, onStart, onHide, onSelect }: any) {
  const [text, setText] = useState('');
  const log = useRef<any>(null);
  const atEnd = useRef(true);
  const running = Boolean(state && state.status !== 'stopped');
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
  const left = queue.some(q => ['queued', 'in_progress', 'ready', 'needs_you'].includes(q.status));

  return <aside className="assistant" aria-label="Assistant">
    <header>
      <Icon name="assistant" size={18} /><strong>Assistant</strong>
      <span className="assistant-status" role="status">{assistantStatus(state)}</span>
      {running && <button type="button" className="link-btn" title="End this conversation. The queue stays; the forms stay open in Chrome." onClick={() => {
        if (state.status === 'idle' || window.confirm('End this conversation? Claude stops where it is. The queue and the forms open in Chrome stay.')) onCall('close');
      }}>End</button>}
      <button type="button" className="icon-btn" aria-label="Hide assistant" title="Hide (it keeps working)" onClick={onHide}><Icon name="close" size={16} /></button>
    </header>

    <div className="assistant-log" ref={log} onScroll={e => {
      const el = e.currentTarget;
      atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    }}>
      {!state?.items?.length && <p className="settings-hint">{left
        ? 'Start the assistant to have Claude fill in your queued applications in Chrome. It asks its questions here, and you review and submit each form.'
        : 'Tick jobs that have documents in the jobs list and choose Start applying. Claude fills them in, in Chrome, and asks its questions here.'}</p>}
      {state?.items?.map(item => <Message key={item.id} item={item} />)}
    </div>

    {!pending.length && <Waiting queue={queue} running={running} onCall={onCall} onStart={onStart} onSelect={onSelect} />}

    {pending.length > 0 && <div className="assistant-asks">
      {pending.map(p => p.kind === 'question'
        ? <Question key={p.id} ask={p} onAnswer={answers => onCall('answer', { id: p.id, answers })} />
        : <Approval key={p.id} ask={p} onAnswer={allow => onCall('answer', { id: p.id, allow })} />)}
    </div>}

    <form onSubmit={e => { e.preventDefault(); send(); }}>
      {!running && left && <button type="button" className="primary-btn" onClick={() => onStart()}>Start assistant</button>}
      <textarea rows={2} value={text} aria-label="Message to the assistant" placeholder={pending.length ? 'Or answer in your own words' : 'Message Claude'}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="assistant-send">
        {state?.status === 'working' && <button type="button" className="clear-btn" onClick={() => onCall('stop')}>Stop</button>}
        <button type="submit" className="primary-btn" disabled={!text.trim() || state?.status === 'starting'}>Send</button>
      </div>
    </form>
  </aside>;
}

function Message({ item }: any) {
  if (item.kind === 'steps') return <details className="assistant-steps">
    <summary>{item.steps.at(-1)}{item.steps.length > 1 && <span> · {item.steps.length} steps</span>}</summary>
    <ol>{item.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
  </details>;
  // renderMarkdown escapes the text before adding markup.
  if (item.kind === 'assistant') return <div className="assistant-msg" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.text) }} />;
  return <p className={'assistant-' + item.kind}>{item.text}</p>;
}

// Applications that wait for the person: ones to submit, and ones Claude couldn't finish.
function Waiting({ queue, running, onCall, onStart, onSelect }: any) {
  const rows = queue.filter(q => q.status === 'ready' || q.status === 'needs_you');
  if (!rows.length) return null;
  const retry = q => {
    const message = `Carry on with #${q.job_id} (${q.company}): take it with next_application and its job_id. I have not submitted it. If its form is still open in your tabs, finish it there. Ask me for what is missing.`;
    onStart(message);
  };
  return <ul className="assistant-waiting" aria-label="Applications waiting for you">
    {rows.map(q => <li key={q.job_id}>
      <button type="button" className="link-btn" onClick={() => onSelect(q.job_id)}>#{q.job_id} · {q.company}</button>
      <span className="queue-status">{q.status === 'ready' ? 'Ready to submit in Chrome' : 'Needs you'}</span>
      {q.note && <details><summary>{q.note}</summary></details>}
      <span className="assistant-row-actions">
        <button type="button" className="clear-btn" title="Record it as Applied" onClick={() => onCall('submitted', { jobId: q.job_id })}>I submitted it</button>
        {(q.status === 'needs_you' || !running) && <button type="button" className="clear-btn" title="Claude takes this job up again and asks for what is missing" onClick={() => retry(q)}>Carry on with it</button>}
      </span>
    </li>)}
  </ul>;
}

function Approval({ ask, onAnswer }: any) {
  return <div className="assistant-ask" role="group" aria-label={ask.title}>
    <strong>{ask.title}</strong>
    {ask.detail && <pre>{ask.detail}</pre>}
    <div className="bulk-actions">
      <button type="button" className="primary-btn" onClick={() => onAnswer(true)}>{ask.allowLabel}</button>
      <button type="button" className="clear-btn" onClick={() => onAnswer(false)}>Don't allow</button>
    </div>
  </div>;
}

function Question({ ask, onAnswer }: any) {
  const [picked, setPicked] = useState<Record<number, string[]>>({});
  const [own, setOwn] = useState<Record<number, string>>({});
  const { questions } = ask;
  const pick = (i, q, label) => {
    setPicked(prev => {
      const now = prev[i] ?? [];
      return { ...prev, [i]: q.multiSelect ? (now.includes(label) ? now.filter(l => l !== label) : [...now, label]) : [label] };
    });
    if (!q.multiSelect) setOwn(prev => ({ ...prev, [i]: '' }));
  };
  return <form className="assistant-ask" onSubmit={e => { e.preventDefault(); onAnswer(questionAnswers(questions, picked, own)); }}>
    {questions.map((q, i) => <fieldset key={i}>
      <legend>{q.question}</legend>
      {(q.options ?? []).map(o => <label key={o.label}>
        <input type={q.multiSelect ? 'checkbox' : 'radio'} name={`${ask.id}-${i}`} checked={(picked[i] ?? []).includes(o.label)} onChange={() => pick(i, q, o.label)} />
        <span><b>{o.label}</b>{o.description && <small>{o.description}</small>}{o.preview && <pre>{o.preview}</pre>}</span>
      </label>)}
      <textarea rows={2} aria-label={`Your own answer to: ${q.question}`} placeholder="Your own answer" value={own[i] ?? ''} onChange={e => {
        const value = e.target.value;
        setOwn(prev => ({ ...prev, [i]: value }));
        if (!q.multiSelect && value) setPicked(prev => ({ ...prev, [i]: [] }));
      }} />
    </fieldset>)}
    <button type="submit" className="primary-btn" disabled={!questionsAnswered(questions, picked, own)}>Answer</button>
  </form>;
}
