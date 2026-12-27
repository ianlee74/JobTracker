import { useEffect, useRef, useState } from 'react';
import { callError, desktop } from './desktop';

export const signInCall = (op: 'state' | 'start' | 'code' | 'cancel', args: any = {}) => desktop!.call('claudeSignIn', { op, ...args });

/**
 * Claude Code's own sign-in, which everything that runs on the Claude subscription uses: a button
 * instead of a terminal (src/main/claude-account.ts). The page opens in the default browser; the
 * code is only for when that page can't reach this computer.
 */
export function SignInCard({ now, onCancel }: any) {
  const [code, setCode] = useState('');
  const [failed, setFailed] = useState('');
  const { status, url } = now;
  const error = failed || now.error;
  const call = (op, args = {}) => { setFailed(''); signInCall(op, args).catch(err => setFailed(callError(err))); };
  return <form className="assistant-ask claude-signin" aria-label="Sign in to Claude" onSubmit={e => {
    e.preventDefault();
    if (status === 'needed') call('start');
    else if (code.trim()) { call('code', { code }); setCode(''); }
  }}>
    <strong>{status === 'needed' ? 'Sign in to Claude' : status === 'checking' ? 'Checking the sign-in…' : 'Finish signing in in your browser'}</strong>
    {status === 'needed' && <p>JobTracker uses this account for searches, documents and the assistant. Use the same one as in the Claude in Chrome extension.</p>}
    {status === 'opening' && <p role="status">Opening your browser…</p>}
    {status === 'waiting' && <p role="status">JobTracker carries on by itself once you have signed in.
      {url && <> <button type="button" className="link-btn" onClick={() => desktop?.call('openWeb', { url })}>Open the page again</button></>}</p>}
    {error && <div className="assistant-error" role="alert">{error}</div>}
    {status === 'waiting' && url && <details open={Boolean(error) || undefined}>
      <summary>The page shows a code</summary>
      <input type="text" value={code} aria-label="Code from the sign-in page" placeholder="Paste the code" autoComplete="off" spellCheck={false} onChange={e => setCode(e.target.value)} />
      <button type="submit" className="clear-btn" disabled={!code.trim()}>Use this code</button>
    </details>}
    {status !== 'checking' && <div className="bulk-actions">
      {status === 'needed'
        ? <button type="submit" className="primary-btn">{error ? 'Try again' : 'Sign in to Claude'}</button>
        : <button type="button" className="clear-btn" onClick={() => { call('cancel'); onCancel?.(); }}>Cancel</button>}
    </div>}
  </form>;
}

/** Title bar → Sign in to Claude: shown while Claude Code isn't signed in. One click opens the browser; the card below it shows how it goes. */
export function SignInButton() {
  const [now, setNow] = useState<any>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!desktop) return;
    let stale = false;
    const off = desktop.on('claude.signIn', s => { stale = true; setNow(s); });
    signInCall('state').then(s => { if (!stale) setNow(s); }).catch(() => {});
    return off;
  }, []);
  useEffect(() => { if (!now) setOpen(false); }, [now]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  if (!now) return null;
  const needed = now.status === 'needed';
  return <div className="tb-signin" ref={box}>
    <button type="button" className="tb-update" aria-expanded={open}
      title={needed ? "Claude Code isn't signed in, so searches, documents and the assistant can't use your Claude subscription" : 'Show the sign-in'}
      onClick={() => {
        if (needed) { setOpen(true); signInCall('start').catch(() => {}); }
        else setOpen(o => !o);
      }}>{needed ? 'Sign in to Claude' : 'Signing in to Claude…'}</button>
    {open && <div className="tb-signin-card"><SignInCard now={now} onCancel={() => setOpen(false)} /></div>}
  </div>;
}
