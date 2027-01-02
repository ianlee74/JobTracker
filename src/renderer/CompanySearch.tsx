import { useCallback, useEffect, useState } from 'react';
import { fetchSearches, runSearchNow } from './api';
import { desktop } from './desktop';
import Icon from './Icon';

// "Search jobs" on the companies page and on a company's page: runs the selected person's job
// search on that one company. Only one search runs per person at a time.

/** The person's running search, and the last one-company search started here, for the button and the notice. */
export function useCompanySearch(personId, aiReady) {
  const [runs, setRuns] = useState<any[]>([]);
  const [startedId, setStartedId] = useState<number | null>(null);
  const [starting, setStarting] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    if (personId == null) return Promise.resolve();
    return fetchSearches(personId).then(d => setRuns(d.runs)).catch(() => {});
  }, [personId]);

  useEffect(() => {
    setRuns([]); setStartedId(null); setError('');
    load();
    return desktop?.on('search.changed', () => load());
  }, [load]);

  const running = runs.find(r => r.person_id === personId && r.status === 'running');

  // Another process's search (a scheduled task) sends no event when it ends.
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [running?.id, load]);

  const start = async (company) => {
    setStarting(company);
    setError('');
    try {
      const run = await runSearchNow(personId, company);
      setStartedId(run.id);
    } catch (err) {
      setError(`Couldn't search ${company}: ${err.message}`);
    } finally {
      await load();
      setStarting('');
    }
  };

  return {
    aiReady, running, starting, error, start,
    shown: running?.company ? running : runs.find(r => r.id === startedId),
    dismiss: () => { setStartedId(null); setError(''); }
  };
}

export function CompanySearchButton({ company, search, personName, className = '' }: any) {
  const { aiReady, running, starting, start } = search;
  const mine = starting === company.name || running?.company === company.name;
  const blocked = !aiReady ? 'No AI provider is ready. Set one up in Settings → AI.'
    : company.not_interested ? `${company.name} is marked Not Interested. Clear that to search it.`
    : company.at_application_limit ? `You have ${company.open_applications} of ${company.max_open_applications} allowed applications open at ${company.name}. Searches skip it until one closes.`
    : running || starting ? 'A search is already running. Only one runs at a time.'
    : '';
  return (
    <button
      type="button"
      className={`clear-btn company-search-btn ${className}`}
      onClick={() => start(company.name)}
      disabled={Boolean(blocked)}
      aria-label={`Search jobs at ${company.name}`}
      title={blocked || `Run ${personName ? `${personName}'s` : 'the'} job search now, on ${company.name} only`}
    >
      {mine ? <span className="spinner" aria-hidden="true" /> : <Icon name="search" size={14} />}
      {mine ? 'Searching…' : 'Search jobs'}
    </button>
  );
}

const OUTCOME = {
  failed: r => `The ${r.company} search failed: ${r.error}`,
  cancelled: r => `The ${r.company} search was cancelled.`,
  timed_out: r => `The ${r.company} search reached its time limit.`,
  succeeded: r => `Finished searching ${r.company}.`
};

/** What the one-company search is doing, or how it went, with a way to its report. */
export function CompanySearchNotice({ search, onOpenSearches }: any) {
  const { shown: run, error, dismiss } = search;
  if (error) return <div className="error-banner" role="alert">{error} <button type="button" className="link-btn" onClick={dismiss}>Dismiss</button></div>;
  if (!run) return null;
  const live = run.status === 'running';
  const added = `${run.jobs_added} job${run.jobs_added === 1 ? '' : 's'} added.`;
  return (
    <div className="company-search-notice" role="status">
      {live && <span className="spinner" aria-hidden="true" />}
      <span>{live ? `Searching ${run.company} for jobs. You can keep working.` : `${OUTCOME[run.status]?.(run) ?? ''} ${run.status === 'failed' && !run.jobs_added ? '' : added}`}</span>
      <button type="button" className="link-btn" onClick={onOpenSearches}>{live ? 'View progress' : 'View report'}</button>
      {!live && <button type="button" className="link-btn" onClick={dismiss}>Dismiss</button>}
    </div>
  );
}
