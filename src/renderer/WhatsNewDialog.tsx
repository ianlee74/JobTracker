import { useEffect, useState } from 'react';
import { fetchWhatsNew, markWhatsNewSeen } from './api';

const RETRY_MS = 5 * 60_000;

/** After an update: the changes in every release since the version last used (src/main/whats-new.ts). */
export function useWhatsNew(enabled: boolean) {
  const [news, setNews] = useState<any>(null);
  useEffect(() => {
    if (!enabled) return;
    let timer: any = null;
    let gone = false;
    // The notes come from GitHub: without a connection, try again later.
    const load = () => fetchWhatsNew()
      .then(n => { if (!gone) setNews(n); })
      .catch(() => { if (!gone) timer = setTimeout(load, RETRY_MS); });
    load();
    return () => { gone = true; clearTimeout(timer); };
  }, [enabled]);
  const close = () => {
    setNews(null);
    markWhatsNewSeen().catch(() => {});
  };
  return { news, close };
}

export default function WhatsNewDialog({ news, onClose }: any) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop">
      <div className="add-job-form whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
        <div className="form-title" id="whats-new-title">JobTracker was updated to {news.version}</div>
        <p className="settings-hint">{news.since ? `What changed since ${news.since}:` : 'What changed:'}</p>
        <div className="whats-new-list" tabIndex={0} role="region" aria-label="Changes">
          {news.releases.map(r => (
            <section key={r.version}>
              <h3>{r.version}{r.date && <span>{new Date(r.date).toLocaleDateString()}</span>}</h3>
              <ul>{r.changes.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </section>
          ))}
        </div>
        <div className="form-actions">
          <button type="button" className="primary-btn" autoFocus onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>
  );
}
