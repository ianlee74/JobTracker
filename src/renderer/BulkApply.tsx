import React, { useState } from 'react';
import { QUEUE_LABELS, applyBlockers, applyTag, bulkTargets, queueSummary, resumeLabel, unfinished } from './bulk';
import { desktop } from './desktop';
import ConfirmButton from './InlineConfirm';

export async function copyText(text: string) {
  if (desktop) await desktop.call('copyText', { text });
  else await navigator.clipboard.writeText(text);
}

// Marks a job Claude is applying to, wherever the job is shown.
export function ApplyTag({ row }: any) {
  const tag = applyTag(row);
  return tag && <span className={'apply-tag apply-' + row.status} title={tag.title}>{tag.label}</span>;
}

// What to do with the ticked jobs. Start applying does the steps before it too, for the jobs that
// still need them. Ticked jobs stay ticked while filters hide them (marking new jobs Interested can do that).
export function BulkBar({ selected, shownIds, canGenerate, onMarkInterested, onGenerate, onStartApplying, onClear }: any) {
  const targets = bulkTargets(selected, canGenerate);
  const hidden = selected.filter(job => !shownIds.has(job.id)).length;
  const blockers = applyBlockers(selected, canGenerate);
  return <div className="bulk-bar" role="group" aria-label="Actions for selected jobs">
    <span className="bulk-count"><b>{selected.length} selected</b>{hidden > 0 && ` (${hidden} hidden by filters)`}
      <button type="button" className="link-btn" onClick={onClear}>Clear</button></span>
    <div className="bulk-actions">
      <button type="button" className="clear-btn" disabled={!targets.interested.length} title={canGenerate ? 'Also writes their resumes and cover letters' : undefined} onClick={() => onMarkInterested(targets.interested)}>
        Mark Interested ({targets.interested.length})
      </button>
      <button type="button" className="clear-btn" disabled={!canGenerate || !targets.generate.length}
        title={canGenerate ? 'Write the missing resumes and cover letters, one job at a time' : 'Set up an AI provider in Settings → AI first'}
        onClick={() => onGenerate(targets.generate)}>
        Generate docs ({targets.generate.length})
      </button>
      <button type="button" className="primary-btn" disabled={!targets.apply.length}
        title={canGenerate ? 'Marks new jobs Interested, writes missing documents, and starts each application as soon as its documents are ready' : undefined}
        onClick={() => onStartApplying(targets.apply)}>
        Start applying ({targets.apply.length})
      </button>
    </div>
    {blockers && <span className="settings-hint">Not ready to apply: {blockers}.</span>}
  </div>;
}

// Progress of "Generate docs" for several jobs, and what failed.
// applying: Claude is to apply to some of the jobs once they have their documents. held: the person
// stopped Claude meanwhile.
export function BulkGeneration({ generation, applying, held, onStop, onDismiss }: any) {
  const { running, stopping, done, total, current, failures } = generation;
  return <div className="bulk-panel" role="status">
    <div className="bulk-panel-head">
      <span>{running
        ? <>Generating documents: <b>{done + 1} of {total}</b>{current && ` · ${current}`}</>
        : <>Documents generated for <b>{done - failures.length} of {total}</b> jobs{done < total && ' (stopped)'}</>}</span>
      {running
        ? <button type="button" className="link-btn" disabled={stopping} onClick={onStop}>{stopping ? 'Stopping after this one…' : 'Stop'}</button>
        : <button type="button" className="link-btn" onClick={onDismiss}>Dismiss</button>}
    </div>
    {running && applying && <p className="settings-hint">{held
      ? 'You stopped Claude, so jobs wait in the queue once their documents are ready. Choose Resume to carry on.'
      : 'Claude starts each application as soon as its documents are ready. Stop cancels the ones not started yet.'}</p>}
    {failures.length > 0 && <ul>{failures.map(f => <li key={f.id} className="settings-warn">{f.label}: {f.error}</li>)}</ul>}
  </div>;
}

// The application queue Claude works through. Its rows change as Claude records results.
export function ApplicationQueue({ queue, command, canResume, onResume, onClear, onSelect }: any) {
  const [copied, setCopied] = useState('');
  const left = unfinished(queue);
  const copy = () => copyText(command).then(() => setCopied('Copied'), () => setCopied("Couldn't copy"));
  return <div className="bulk-panel">
    <div className="bulk-panel-head">
      <span><b>Applications</b> · {queueSummary(queue)}</span>
      <ConfirmButton className="link-btn" when={left.length > 0} ask="Clear the application queue? The jobs keep their statuses and documents." yes="Clear" onConfirm={onClear}>Clear</ConfirmButton>
    </div>
    {left.length > 0 && <>
      <p className="settings-hint">Claude fills in each application in Chrome and leaves it open for you to review and submit.
        It runs on your Claude subscription and needs the Claude in Chrome extension.</p>
      <div className="bulk-actions">
        {canResume && <button type="button" className="clear-btn" title={'Carry on with ' + left.map(q => '#' + q.job_id).join(', ')} onClick={onResume}>{resumeLabel(left)}</button>}
        <button type="button" className="link-btn" title="To paste into a Claude Code session you started yourself" onClick={copy}>{copied || 'Copy prompt'}</button>
      </div>
    </>}
    <details>
      <summary>Show jobs</summary>
      <ul>{queue.map(q => <li key={q.job_id}>
        <button type="button" className="link-btn" onClick={() => onSelect(q.job_id)}>#{q.job_id} · {q.title} at {q.company}</button>
        <span className={'queue-status queue-' + q.status}>{QUEUE_LABELS[q.status]}</span>
        {q.note && <span className="settings-hint">{q.note}</span>}
      </li>)}</ul>
    </details>
  </div>;
}
