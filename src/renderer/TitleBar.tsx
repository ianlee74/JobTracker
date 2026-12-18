import { useEffect, useState } from 'react';
import { apiUrl, desktop } from './desktop';

/** Title bar → Update: shown once a downloaded update is ready (see src/main/updater.ts). */
function UpdateButton() {
  const [u, setU] = useState<any>(null);
  useEffect(() => {
    if (!desktop) return;
    fetch(apiUrl('/api/update')).then(r => r.json()).then(setU).catch(() => {});
    return desktop.on('update.state', s => setU(s));
  }, []);
  if (u?.status !== 'ready') return null;
  const install = () => fetch(apiUrl('/api/update/install'), { method: 'POST' }).then(r => r.json()).then(setU).catch(() => {});
  return (
    <button className="tb-update" onClick={install} disabled={u.waitingForSearch}
      title={u.waitingForSearch ? 'Installs when the running search finishes' : `Restart into JobTracker ${u.version}`}>
      {u.waitingForSearch ? 'Update after search…' : `Update to ${u.version}`}
    </button>
  );
}

/**
 * The window's title bar, drawn by the page because the window has no Windows frame (as in
 * Night Shift): the hound and name on the left, and the minimize, maximize and close buttons on
 * the right. The empty part drags the window; double-clicking it maximizes.
 */
export default function TitleBar() {
  const [state, setState] = useState({ maximized: false, fullScreen: false });
  useEffect(() => {
    if (!desktop) return;
    void desktop.window('state').then(s => s && setState(s));
    return desktop.on('window.state', s => setState(s as typeof state));
  }, []);
  if (!desktop || state.fullScreen) return null;
  const mac = desktop.platform === 'darwin';
  return (
    <header className={mac ? 'titlebar mac' : 'titlebar'} onDoubleClick={e => {
      if (e.target === e.currentTarget) void desktop!.window('maximize').then(s => s && setState(s));
    }}>
      <img className="tb-logo" src="/hound.png" alt="" width={16} height={16} />
      <span className="tb-name">JobTracker</span>
      <span className="tb-grow" />
      <UpdateButton />
      {!mac && (
        <div className="tb-controls">
          <button className="tb-btn" aria-label="Minimize" title="Minimize" onClick={() => void desktop!.window('minimize')}>
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
          </button>
          <button className="tb-btn" aria-label={state.maximized ? 'Restore' : 'Maximize'} title={state.maximized ? 'Restore' : 'Maximize'}
            onClick={() => void desktop!.window('maximize').then(s => s && setState(s))}>
            {state.maximized
              ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="M2.5 2.5V.5h7v7h-2" /><rect x=".5" y="2.5" width="7" height="7" /></svg>
              : <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><rect x=".5" y=".5" width="9" height="9" /></svg>}
          </button>
          <button className="tb-btn tb-close" aria-label="Close" title="Close" onClick={() => void desktop!.window('close')}>
            <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor"><path d="M0 0l10 10M10 0L0 10" /></svg>
          </button>
        </div>
      )}
    </header>
  );
}
