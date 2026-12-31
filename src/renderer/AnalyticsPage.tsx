import { useEffect, useMemo, useState } from 'react';
import { summarize, type AnalyticsJob } from '../shared/analytics';
import { fetchAnalytics } from './api';
import { STATUS_COLORS, formatShortDate } from './constants';
import { onDbChanged } from './desktop';

// Analytics (rail → Analytics): how many jobs were applied to, day by day, and what came of them.

const RANGES = [
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' },
  { days: 90, label: '90 days' },
  { days: null, label: 'All time' }
];
const RANGE_KEY = 'jobtracker.analyticsDays';

function savedRange(): number | null {
  try {
    const saved = localStorage.getItem(RANGE_KEY);
    if (saved === 'all') return null;
    return RANGES.some(r => r.days === Number(saved)) ? Number(saved) : 30;
  } catch { return 30; }
}

const jobsText = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`;
const percent = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '–');
const rate = (n: number) => (n > 0 && n < 0.1 ? '<0.1' : n.toLocaleString('en-US', { maximumFractionDigits: 1 }));

// A round step that gives at most four gridlines.
function axisStep(max: number) {
  for (let unit = 1; ; unit *= 10) for (const n of [1, 2, 5]) if (max / (n * unit) <= 4) return n * unit;
}

function Tile({ label, value, note }: any) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
}

function Columns({ buckets, weekly, average }: any) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...buckets.map(b => b.count));
  const step = axisStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  const name = b => (b.from === b.to
    ? new Date(`${b.from}T00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    : `${formatShortDate(b.from)} – ${formatShortDate(b.to)}`);
  const every = Math.ceil(buckets.length / 7);
  const shown = active == null ? null : buckets[active];
  const onKeyDown = e => {
    const to = { ArrowLeft: (active ?? buckets.length) - 1, ArrowRight: (active ?? -1) + 1, Home: 0, End: buckets.length - 1 }[e.key as string];
    if (to == null) return;
    e.preventDefault();
    setActive(Math.min(buckets.length - 1, Math.max(0, to)));
  };
  return (
    <>
      <div className="columns" tabIndex={0} role="group" onKeyDown={onKeyDown} onBlur={() => setActive(null)} onMouseLeave={() => setActive(null)}
        aria-label={`Applications per ${weekly ? 'week' : 'day'}. Use the arrow keys to read each one, or open the table below.`}>
        <div className="columns-plot">
          {ticks.map(t => <div key={t} className="columns-tick" style={{ bottom: `${(100 * t) / top}%` }}><span>{t.toLocaleString('en-US')}</span></div>)}
          <div className="columns-bars">
            {buckets.map((b, i) => (
              <div key={b.from} className={active === i ? 'column active' : 'column'} onMouseEnter={() => setActive(i)}>
                <i style={{ height: `${(100 * b.count) / top}%` }} />
                {(buckets.length - 1 - i) % every === 0 && <span className="column-label">{formatShortDate(b.to)}</span>}
              </div>
            ))}
          </div>
          {average > 0 && <div className="columns-average" style={{ bottom: `${(100 * average) / top}%` }} />}
          {shown && (
            <div className="chart-tip" style={{ left: `clamp(70px, ${(100 * (active! + 0.5)) / buckets.length}%, calc(100% - 70px))` }}>
              <b>{jobsText(shown.count)}</b><span>{name(shown)}</span>
            </div>
          )}
        </div>
      </div>
      <div className="visually-hidden" aria-live="polite">{shown && `${name(shown)}: ${jobsText(shown.count)}`}</div>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <table>
          <thead><tr><th>{weekly ? 'Week' : 'Day'}</th><th>Applications</th></tr></thead>
          <tbody>{[...buckets].reverse().map(b => <tr key={b.from}><td>{name(b)}</td><td>{b.count}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

// Named bars with their number at the end; share adds each one's part of the first or the total.
function Bars({ rows, of }: any) {
  const max = Math.max(1, ...rows.map(r => r.count));
  return (
    <ul className="bars">
      {rows.map(r => (
        <li key={r.name}>
          <span className="bars-name">{r.name}</span>
          <span className="bars-track"><i style={{ width: `${(100 * r.count) / max}%`, background: r.color }} /></span>
          <span className="bars-value">{r.count.toLocaleString('en-US')}</span>
          {of != null && <span className="bars-share">{percent(r.count, of)}</span>}
        </li>
      ))}
    </ul>
  );
}

export default function AnalyticsPage({ personId, personName, shared }: any) {
  const [jobs, setJobs] = useState<AnalyticsJob[] | null>(null);
  const [error, setError] = useState('');
  const [days, setDays] = useState<number | null>(savedRange);
  const [everyone, setEveryone] = useState(false);

  useEffect(() => {
    let stale = false;
    const load = () => fetchAnalytics(everyone ? null : personId)
      .then(d => { if (!stale) { setJobs(d.jobs); setError(''); } }).catch(err => { if (!stale) setError(err.message); });
    load();
    let timer: any = null;
    const off = onDbChanged(() => { clearTimeout(timer); timer = setTimeout(load, 250); });
    return () => { stale = true; off(); clearTimeout(timer); };
  }, [personId, everyone]);

  const pickRange = (value: number | null) => {
    setDays(value);
    try { localStorage.setItem(RANGE_KEY, value == null ? 'all' : String(value)); } catch { /* not remembered */ }
  };

  const s = useMemo(() => (jobs ? summarize(jobs, days) : null), [jobs, days]);
  const f = s?.funnel;
  const change = s?.previous == null ? null : f!.applied - s.previous;

  return (
    <div className="analytics-page">
      <h1>Analytics</h1>
      <div className="controls">
        <div className="segments" role="group" aria-label="Period">
          {RANGES.map(r => <button key={r.label} type="button" aria-pressed={days === r.days} onClick={() => pickRange(r.days)}>{r.label}</button>)}
        </div>
        {shared && (
          <div className="segments" role="group" aria-label="Whose jobs">
            <button type="button" aria-pressed={!everyone} onClick={() => setEveryone(false)}>{personName}</button>
            <button type="button" aria-pressed={everyone} onClick={() => setEveryone(true)}>Everyone</button>
          </div>
        )}
      </div>
      {error && <div className="error-banner">{error}</div>}
      {s && f && (
        <>
          <div className="stat-tiles">
            <Tile label="Jobs found" value={s.found.toLocaleString('en-US')} note={days == null ? 'in total' : `${jobs!.length.toLocaleString('en-US')} in total`} />
            <Tile label="Applied" value={f.applied.toLocaleString('en-US')}
              note={change == null ? `${percent(f.applied, s.found)} of jobs found` : change === 0 ? `Same as the ${days} days before` : `${Math.abs(change)} ${change > 0 ? 'more' : 'fewer'} than the ${days} days before`} />
            <Tile label="Applied per day" value={rate(s.perDay)} note={s.best ? `Best: ${s.best.count} on ${formatShortDate(s.best.day)}` : 'No applications yet'} />
            <Tile label="Heard back" value={percent(f.heard, f.applied)} note={s.medianWait == null ? `${f.heard} of ${f.applied}` : `Usually after ${s.medianWait} ${s.medianWait === 1 ? 'day' : 'days'}`} />
            <Tile label="Got an interview" value={percent(f.interviewed, f.applied)} note={`${f.interviewed} of ${f.applied}`} />
            <Tile label="Offers" value={f.offers} note={`${percent(f.offers, f.applied)} of applications`} />
          </div>
          {!f.applied ? (
            <section className="chart-card"><p className="settings-hint">No applications in this period. Mark a job Applied and it shows up here.</p></section>
          ) : (
            <div className="chart-grid">
              <section className="chart-card wide">
                <h2>Applications per {s.weekly ? 'week' : 'day'}</h2>
                <p className="settings-hint"><i className="average-key" /> Average: {rate(s.weekly ? s.perDay * 7 : s.perDay)}
                  {s.estimated > 0 && ` · The day is estimated for ${jobsText(s.estimated)} applied to before JobTracker kept a history.`}</p>
                <Columns key={`${days}-${everyone}`} buckets={s.buckets} weekly={s.weekly} average={s.weekly ? s.perDay * 7 : s.perDay} />
              </section>
              <section className="chart-card">
                <h2>How far they got</h2>
                <Bars of={f.applied} rows={[{ name: 'Applied', count: f.applied }, { name: 'Heard back', count: f.heard }, { name: 'Interview', count: f.interviewed }, { name: 'Offer', count: f.offers }]} />
              </section>
              <section className="chart-card">
                <h2>Where they stand now</h2>
                <Bars of={f.applied} rows={s.statuses.map(r => ({ name: r.name === 'Applied' ? 'Waiting to hear' : r.name, count: r.count, color: STATUS_COLORS[r.name] }))} />
              </section>
              <section className="chart-card">
                <h2>What gets answers</h2>
                <table className="source-table">
                  <thead><tr><th>How you applied</th><th>Applied</th><th>Heard back</th><th>Interview</th></tr></thead>
                  <tbody>{s.sources.map(r => (
                    <tr key={r.name}><td>{r.name}</td><td>{r.applied}</td><td>{percent(r.heard, r.applied)}</td><td>{percent(r.interviewed, r.applied)}</td></tr>
                  ))}</tbody>
                </table>
              </section>
              <section className="chart-card">
                <h2>Why jobs were passed over</h2>
                {s.passed ? <>
                  <p className="settings-hint">{jobsText(s.passed)}{s.reasons.reduce((n, r) => n + r.count, 0) > s.passed && '. A job with two reasons counts under both.'}</p>
                  <Bars rows={s.reasons} />
                </> : <p className="settings-hint">No jobs marked Not Interested in this period.</p>}
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
