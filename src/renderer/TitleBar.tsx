import { useEffect, useState, type MouseEvent } from 'react';
import { apiUrl, desktop } from './desktop';
import Icon from './Icon';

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

/** Where App portals its controls: the hamburger and rail toggle, then the person and gear. */
export const TITLEBAR_SLOT_START = 'tb-slot-start';
export const TITLEBAR_SLOT_END = 'tb-slot-end';

/**
 * The window's title bar, drawn by the page because the window has no Windows frame. It lives
 * outside App and outside the error boundary, so the window can always be closed, restored or
 * taken out of full screen, even when App has crashed.
 *
 * Left to right: App's start slot (☰ and the rail toggle), the hound and name, the drag area,
 * Update, App's end slot (person and ⚙), the full-screen toggle and the window buttons. The empty
 * part drags the window; double-clicking it maximizes (not in full screen). Without the desktop
 * bridge (a plain browser) it still renders, minus the full-screen toggle and window buttons.
 */
export default function TitleBar() {
  const [state, setState] = useState({ maximized: false, fullScreen: false });
  useEffect(() => {
    if (!desktop) return;
    void desktop.window('state').then(s => s && setState(s));
    return desktop.on('window.state', s => setState(s as typeof state));
  }, []);
  const mac = desktop?.platform === 'darwin';
  const full = state.fullScreen;
  const onBarDoubleClick = (e: MouseEvent) => {
    if (!desktop || full) return;
    if (e.target === e.currentTarget || (e.target as HTMLElement).classList?.contains('tb-grow')) {
      void desktop.window('maximize').then(s => s && setState(s));
    }
  };
  return (
    <header className={['titlebar', mac && 'mac', full && 'full'].filter(Boolean).join(' ')} onDoubleClick={onBarDoubleClick}>
      <div id={TITLEBAR_SLOT_START} className="tb-slot" />
      <img className="tb-logo" src="/hound.png" alt="" width={16} height={16} />
      <span className="tb-name">JobTracker</span>
      <span className="tb-grow" />
      <div className="tb-nodrag"><UpdateButton /></div>
      <div id={TITLEBAR_SLOT_END} className="tb-slot" />
      {desktop && (
        <div className="tb-nodrag">
          <button className="tb-icon" aria-label={full ? 'Exit full screen' : 'Full screen'} title={full ? 'Exit full screen' : 'Full screen'}
            onClick={() => void desktop!.window('fullscreen').then(s => s && setState(s))}>
            <Icon name={full ? 'fullscreen-exit' : 'fullscreen'} size={16} />
          </button>
        </div>
      )}
      {desktop && !mac && (
        <div className="tb-controls">
          {!full && (
            <>
              <button className="tb-btn" aria-label="Minimize" title="Minimize" onClick={() => void desktop!.window('minimize')}>
                <svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" strokeWidth="1" /></svg>
              </button>
              <button className="tb-btn" aria-label={state.maximized ? 'Restore' : 'Maximize'} title={state.maximized ? 'Restore' : 'Maximize'}
                onClick={() => void desktop!.window('maximize').then(s => s && setState(s))}>
                {state.maximized
                  ? <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><path d="M2.5 2.5V.5h7v7h-2" /><rect x=".5" y="2.5" width="7" height="7" /></svg>
                  : <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor"><rect x=".5" y=".5" width="9" height="9" /></svg>}
              </button>
            </>
          )}
          <button className="tb-btn tb-close" aria-label="Close" title="Close" onClick={() => void desktop!.window('close')}>
            <svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor"><path d="M0 0l10 10M10 0L0 10" /></svg>
          </button>
        </div>
      )}
    </header>
  );
}
