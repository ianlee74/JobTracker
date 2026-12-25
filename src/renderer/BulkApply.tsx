import React, { useState } from 'react';
import { QUEUE_LABELS, applyBlockers, applyTag, bulkTargets, queueSummary } from './bulk';
import { desktop } from './desktop';

export async function copyText(text: string) {
  if (desktop) await desktop.call('copyText', { text });
  else await navigator.clipboard.writeText(text);
}

// Marks a job Claude is applying to, wherever the job is shown.
export function ApplyTag({ row }: any) {
  const tag = applyTag(row);
  return tag && <span className={'apply-tag apply-' + row.status} title={tag.title}>{tag.label}</span>;
}

// What to do with the ticked jobs: the steps of applying to several at once, in order. Ticked
// jobs stay ticked while filters hide them (marking new jobs Interested can do that).
export function BulkBar({ selected, shownIds, canGenerate, generation, onMarkInterested, onGenerate, onStartApplying, onClear }: any) {
  const targets = bulkTargets(selected);
  const hidden = selected.filter(job => !shownIds.has(job.id)).length;
  const blockers = applyBlockers(selected);
  return <div className="bulk-bar" role="group" aria-label="Actions for selected jobs">
    <span className="bulk-count"><b>{selected.length} selected</b>{hidden > 0 && ` (${hidden} hidden by filters)`}
      <button type="button" className="link-btn" onClick={onClear}>Clear</button></span>
    <div className="bulk-actions">
      <button type="button" className="clear-btn" disabled={!targets.interested.length} onClick={() => onMarkInterested(targets.interested)}>
        Mark Interested ({targets.interested.length})
      </button>
      <button type="button" className="clear-btn" disabled={!canGenerate || !targets.generate.length || Boolean(generation?.running)}
        title={canGenerate ? 'Write the missing resumes and cover letters, one job at a time' : 'Set up an AI provider in Settings → AI first'}
        onClick={() => onGenerate(targets.generate)}>
        Generate docs ({targets.generate.length})
      </button>
      <button type="button" className="primary-btn" disabled={!targets.apply.length} onClick={() => onStartApplying(targets.apply)}>
        Start applying ({targets.apply.length})
      </button>
    </div>
    {blockers && <span className="settings-hint">Not ready to apply: {blockers}.</span>}
  </div>;
}

// Progress of "Generate docs" for several jobs, and what failed.
export function BulkGeneration({ generation, onStop, onDismiss }: any) {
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
    {failures.length > 0 && <ul>{failures.map(f => <li key={f.id} className="settings-warn">{f.label}: {f.error}</li>)}</ul>}
  </div>;
}

// The application queue Claude works through. Its rows change as Claude records results.
export function ApplicationQueue({ queue, command, session, onStart, onClear, onSelect }: any) {
  const [copied, setCopied] = useState('');
  const left = queue.some(q => ['queued', 'in_progress', 'ready', 'needs_you'].includes(q.status));
  const copy = () => copyText(command).then(() => setCopied('Copied'), () => setCopied("Couldn't copy"));
  return <div className="bulk-panel">
    <div className="bulk-panel-head">
      <span><b>Applications</b> · {queueSummary(queue)}</span>
      <button type="button" className="link-btn" onClick={() => {
        if (!left || window.confirm('Clear the application queue? The jobs keep their statuses and documents.')) onClear();
      }}>Clear</button>
    </div>
    {left && <>
      <p className="settings-hint">{session === 'started' && <b>Claude opened in its own window. </b>}Claude fills in each application in Chrome
        and leaves it open for you to review and submit. It runs on your Claude subscription and needs the Claude in Chrome extension.
        If its window was closed, start it again: it carries on where it stopped.</p>
      <div className="bulk-actions">
        <button type="button" className="primary-btn" disabled={session === 'starting'} onClick={onStart}>{session === 'starting' ? 'Starting…' : 'Start Claude'}</button>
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
