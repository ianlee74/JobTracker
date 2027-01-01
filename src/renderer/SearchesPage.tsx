import { useCallback, useEffect, useState } from 'react';
import { cancelSearch, fetchJobs, fetchSearches, openSearchTranscript, runSearchNow } from './api';
import { apiUrl, desktop } from './desktop';
import { splitLinks } from '../shared/links';

// Searches (rail → Searches): every automated job search run, live progress and Cancel for
// running ones, and a run's report and the jobs it added.

const STATUS_LABEL = { running: 'Running', succeeded: 'Done', failed: 'Failed', cancelled: 'Cancelled', timed_out: 'Time limit' };
const TRIGGER_LABEL = { manual: 'Run now', schedule: 'Schedule', task: 'Scheduled task', catch_up: 'Catch-up' };
const PROVIDER_LABEL = { 'claude-code': 'Claude subscription', codex: 'ChatGPT subscription', anthropic: 'Anthropic API', openai: 'OpenAI API' };

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function duration(run) {
  if (!run.started_at) return '';
  const end = run.finished_at ? new Date(run.finished_at) : new Date();
  const s = Math.max(0, Math.round((end.getTime() - new Date(run.started_at).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

// Text with its web addresses as links.
function linked(text, key) {
  return splitLinks(text).map((p, i) => (p.href ? <a key={`${key}-l${i}`} href={p.href} target="_blank" rel="noreferrer">{p.text}</a> : p.text));
}

// A small Markdown renderer for reports: headings, bullets, bold, italics, code and links.
function inline(text, key) {
  const parts: any[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(...linked(text.slice(last, m.index), `${key}-${last}`));
    const t = m[0];
    if (t.startsWith('**')) parts.push(<strong key={`${key}-${m.index}`}>{inline(t.slice(2, -2), key)}</strong>);
    else if (t.startsWith('`')) parts.push(<code key={`${key}-${m.index}`}>{linked(t.slice(1, -1), key)}</code>);
    else if (t.startsWith('[')) {
      const lm = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(t)!;
      parts.push(/^https?:/.test(lm[2]) ? <a key={`${key}-${m.index}`} href={lm[2]} target="_blank" rel="noreferrer">{lm[1]}</a> : lm[1]);
    } else parts.push(<em key={`${key}-${m.index}`}>{inline(t.slice(1, -1), key)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) parts.push(...linked(text.slice(last), `${key}-${last}`));
  return parts;
}

export function Markdown({ text }) {
  const blocks: any[] = [];
  let list: any[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={`ul-${blocks.length}`}>{list}</ul>);
    list = [];
  };
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (li) { list.push(<li key={i}>{inline(li[1], i)}</li>); return; }
    flush();
    if (h) blocks.push(<h4 key={i} className={`md-h${h[1].length}`}>{inline(h[2], i)}</h4>);
    else if (line.trim()) blocks.push(<p key={i}>{inline(line, i)}</p>);
  });
  flush();
  return <div className="md">{blocks}</div>;
}

function RunDetail({ run, active, onCancel }) {
  const [jobs, setJobs] = useState<any[] | null>(null);
  const [transcriptError, setTranscriptError] = useState('');
  useEffect(() => setTranscriptError(''), [run.id]);
  useEffect(() => {
    let off = false;
    if (!run.jobs_added) { setJobs([]); return undefined; }
    fetchJobs(run.person_id).then(all => {
      if (off) return;
      const from = run.started_at;
      const to = run.finished_at || '9999';
      setJobs(all.filter(j => j.created_at >= from && j.created_at <= to));
    }).catch(() => setJobs([]));
    return () => { off = true; };
  }, [run.id, run.jobs_added, run.finished_at]);

  return (
    <div className="search-detail">
      <div className="search-detail-head">
        <h2>{run.person_name}'s {run.company ? `${run.company} ` : ''}search · {when(run.started_at)}</h2>
        <span className={`run-status status-${run.status}`}>{STATUS_LABEL[run.status] || run.status}</span>
      </div>
      <div className="settings-hint">
        {TRIGGER_LABEL[run.triggered_by] || run.triggered_by}
        {run.provider ? ` · ${PROVIDER_LABEL[run.provider] || run.provider}${run.model ? ` (${run.model})` : ''}` : ''}
        {` · ${duration(run)} · ${run.jobs_added} added, ${run.jobs_skipped} skipped`}
      </div>
      {run.status === 'running' && (
        <div className="search-live">
          <span className="spinner" aria-hidden="true" /> {active?.progress || 'Working…'}
          <button type="button" className="clear-btn" onClick={() => onCancel(run.id)}>Cancel</button>
        </div>
      )}
      {run.error && <div className={run.status === 'failed' ? 'error-banner' : 'settings-warn'}>{run.error}</div>}
      {run.report && <Markdown text={run.report} />}
      {jobs && jobs.length > 0 && (
        <>
          <h3 className="settings-subhead">Jobs added</h3>
          <ul className="search-jobs">
            {jobs.map(j => (
              <li key={j.id}>
                <button type="button" className="company-link" onClick={() => window.open(apiUrl(`/index.html?editJob=${j.id}`))}>{j.title}</button>
                <span className="muted"> · {j.company}{j.salary ? ` · ${j.salary}` : ''}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {run.transcript_path && (
        <button type="button" className="link-btn search-transcript" onClick={() => { setTranscriptError(''); openSearchTranscript(run.id).catch(err => setTranscriptError(err.message)); }}>Open transcript</button>
      )}
      {transcriptError && <div className="error-banner" role="alert">{transcriptError}</div>}
    </div>
  );
}

export default function SearchesPage({ personId, personName, aiReady, onOpenSettings }) {
  const [data, setData] = useState<any>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<any>(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(() => fetchSearches().then(d => { setData(d); setError(null); }).catch(err => setError(err.message)), []);

  useEffect(() => {
    load();
    const offs = [
      desktop?.on('search.changed', () => load()),
      desktop?.on('search.progress', (p: any) => setData(d => d && { ...d, active: d.active.map(a => (a.runId === p.runId ? { ...a, progress: p.line } : a)) })),
    ];
    // Durations tick while something runs.
    const t = setInterval(() => setData(d => (d && d.active.length ? { ...d } : d)), 1000);
    return () => { offs.forEach(off => off?.()); clearInterval(t); };
  }, [load]);

  const runs = data?.runs ?? [];
  const run = runs.find(r => r.id === selected) ?? runs[0];
  const activeFor = (id) => data?.active.find(a => a.runId === id);

  const runNow = async () => {
    setStarting(true);
    try {
      const r = await runSearchNow(personId);
      setSelected(r.id);
      await load();
    } catch (err) {
      setError(err.message);
      await load();
    } finally {
      setStarting(false);
    }
  };
  const cancel = async (id) => {
    try { await cancelSearch(id); } catch (err) { setError(err.message); }
  };

  return (
    <div className="companies-page searches-page">
      <div className="controls">
        <button className="primary-btn" onClick={runNow} disabled={starting || !personId || !aiReady}>
          {starting ? 'Starting…' : `Run ${personName ? `${personName}'s` : 'a'} search now`}
        </button>
        <span className="hint">
          {!aiReady ? 'No AI provider is ready (Settings → AI). ' : ''}
          Schedules, limits and what to look for are in <button type="button" className="link-btn" onClick={() => onOpenSettings('job-search')}>Settings → Job search</button>.
        </span>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <div className="searches-split">
        <div className="table-wrap">
          <table className="companies-table searches-table">
            <thead>
              <tr><th>Person</th><th>Started</th><th>Trigger</th><th>Status</th><th>Added</th><th>Time</th></tr>
            </thead>
            <tbody>
              {data && !runs.length && (
                <tr><td colSpan={6} className="companies-empty">No searches yet. Set one up in Settings → Job search, or run one now.</td></tr>
              )}
              {runs.map(r => (
                <tr key={r.id} className={run?.id === r.id ? 'selected' : ''} onClick={() => setSelected(r.id)}>
                  <td className="cell-company">{r.person_name}{r.company && <div className="run-progress">{r.company} only</div>}</td>
                  <td>{when(r.started_at)}</td>
                  <td>{TRIGGER_LABEL[r.triggered_by] || r.triggered_by}</td>
                  <td>
                    <span className={`run-status status-${r.status}`}>{STATUS_LABEL[r.status] || r.status}</span>
                    {r.status === 'running' && <div className="run-progress">{activeFor(r.id)?.progress || 'Working…'}</div>}
                  </td>
                  <td>{r.jobs_added}</td>
                  <td>{duration(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {run && <RunDetail run={run} active={activeFor(run.id)} onCancel={cancel} />}
      </div>
    </div>
  );
}
