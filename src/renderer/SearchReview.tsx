import { useEffect, useRef, useState } from 'react';
import { applyChanges, describeChange, type Recommendation } from '../shared/search-review';
import { analyzeSearch } from './api';

type Result = { recommendations: Recommendation[]; resume_checked: boolean };

/**
 * Settings → Job search → Analyze: what conflicts among the answers and with the resume, with a
 * button for each way to settle it. A click changes the form only; Save settings saves it.
 */
export default function SearchReview({ personId, value, onChange, discards, onClose }: { personId: number; value: any; onChange: (v: any) => void; discards: number; onClose: () => void }) {
  // The answers as they were sent: recommendations are about these, whatever has changed since.
  const [base] = useState(value);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  // By recommendation: the label of the option used, or '' when kept as is.
  const [settled, setSettled] = useState<Record<number, string>>({});

  const analyze = async () => {
    setError('');
    try {
      setResult(await analyzeSearch(personId, base));
    } catch (err: any) {
      setError(err.message);
    }
  };
  const asked = useRef(false);
  useEffect(() => { if (!asked.current) { asked.current = true; analyze(); } }, []);

  useEffect(() => { setSettled(s => Object.fromEntries(Object.entries(s).filter(([, how]) => !how))); }, [discards]);

  const recs = result?.recommendations ?? [];
  const settle = (i: number, how: string) => setSettled(s => ({ ...s, [i]: how }));
  const scope = result?.resume_checked ? 'each other or with your resume' : 'each other';

  return (
    <div className="review" role="region" aria-label="Analysis">
      <div className="review-head">
        <strong role="status">
          {error ? "Couldn't analyze your answers"
            : !result ? <><span className="spinner" aria-hidden="true" /> Checking your answers for conflicts…</>
            : recs.length ? `${recs.length} recommendation${recs.length === 1 ? '' : 's'}`
            : `✓ Nothing conflicts with ${scope}.`}
        </strong>
        <button type="button" className="link-btn" onClick={onClose}>{result || error ? 'Close' : 'Cancel'}</button>
      </div>
      {error && <div className="error-banner">{error} <button type="button" className="link-btn" onClick={analyze}>Try again</button></div>}
      {result && !result.resume_checked && <span className="q-hint">Your resume wasn't checked, because none is chosen in Resume & documents.</span>}
      {recs.length > 0 && (
        <>
          <span className="q-hint">Choose what to change. Nothing is saved until you save settings.</span>
          <ul className="review-list">
            {recs.map((r, i) => (
              <li key={i} className="review-item">
                <span className="q-hint">{r.source === 'resume' ? 'Conflicts with your resume' : 'Answers that conflict'}</span>
                <strong>{r.title}</strong>
                {i in settled ? (
                  <span className={settled[i] ? 'settings-ok' : 'q-hint'} role="status">{settled[i] ? `✓ ${settled[i]}` : 'Kept as is'}</span>
                ) : (
                  <>
                    {r.why && <p>{r.why}</p>}
                    {r.options.map((o, j) => {
                      const next = applyChanges(value, o.changes, base);
                      return (
                        <div key={j} className="review-option">
                          <div>
                            {o.changes.map((c, k) => {
                              const d = describeChange(c, base);
                              return (
                                <div key={k} className="review-change">
                                  <span className="q-hint">{d.label}</span>
                                  {d.before && <del>{d.before}</del>}
                                  {d.after && <ins>{d.after}</ins>}
                                </div>
                              );
                            })}
                            {!next && <span className="settings-warn">This answer has changed since. Analyze again to check it.</span>}
                          </div>
                          <button type="button" className="clear-btn" disabled={!next} onClick={() => { onChange(next); settle(i, o.label); }}>{o.label}</button>
                        </div>
                      );
                    })}
                    <div><button type="button" className="link-btn" onClick={() => settle(i, '')}>{r.options.length ? 'Keep as is' : 'Dismiss'}</button></div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
