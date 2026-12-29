import { useEffect, useState } from 'react';
import { callError, desktop } from './desktop';
import type { Report } from '../shared/report';

const feedback = (op: 'info' | 'open' | 'send' | 'signedIn' | 'cancel', report?: Report) => desktop!.call('feedback', { op, report });
const GONE = 'The sign-in to GitHub was cancelled.';

/**
 * A bug report or feature request, sent from here as a GitHub issue (src/main/feedback.ts). In the
 * title bar's dialog, and in the assistant's panel around a report Claude drafted. The first time
 * the person signs in to GitHub with a code; the report goes out by itself after that.
 * onSent gets what happened: the issue, or null when GitHub's own page was opened instead.
 * askDiscard: Cancel asks in the form, in place of its buttons, before what was written is dropped.
 */
export default function ReportForm({ initial, onKeep, onSent, onCancel, askDiscard = false, cancelLabel = 'Cancel' }: any) {
  const [report, setReport] = useState<Report>(initial ?? { type: 'bug', title: '', details: '' });
  const [info, setInfo] = useState<any>(null);
  const [signIn, setSignIn] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [discarding, setDiscarding] = useState(false);
  useEffect(() => { feedback('info').then(setInfo).catch(err => setError(callError(err))); }, []);
  const change = (now: Partial<Report>) => { const next = { ...report, ...now }; setReport(next); setDiscarding(false); return next; };
  const filled = Boolean(report.title.trim() && report.details.trim());

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      if (callError(err) !== GONE) setError(callError(err));
    }
    setSignIn(null);
    setBusy(false);
  };
  const openPage = () => run(async () => { await feedback('open', report); onSent(null, report); });
  const send = () => run(async () => {
    let r = await feedback('send', report);
    if (r.signIn) {
      setSignIn(r.signIn);
      await feedback('signedIn');
      setSignIn(null);
      r = await feedback('send', report);
    }
    if (!r.sent) throw new Error('GitHub signed you in but refused the report.');
    onSent(r.sent, report);
  });
  const cancel = () => {
    if (signIn) void feedback('cancel').catch(() => {});
    else if (askDiscard && (report.title.trim() || report.details.trim())) setDiscarding(true);
    else onCancel(report);
  };
  const continueOnGitHub = async () => {
    await desktop!.call('copyText', { text: signIn.code });
    await desktop!.call('openWeb', { url: signIn.url });
  };

  return <form className="report-form" onSubmit={e => { e.preventDefault(); if (filled && info && !busy && !discarding) void (info.canSend ? send() : openPage()); }}>
    <fieldset disabled={busy}>
      <div className="report-type" role="radiogroup" aria-label="Kind of report">
        {[['bug', 'Bug'], ['feature', 'Feature request']].map(([type, label]) => <label key={type}>
          <input type="radio" name="report-type" checked={report.type === type} onChange={() => { const next = change({ type } as Partial<Report>); onKeep?.(next); }} />{label}
        </label>)}
      </div>
      <label>Title
        <input type="text" value={report.title} maxLength={200} autoFocus={!initial} onChange={e => change({ title: e.target.value })} onBlur={() => onKeep?.(report)} />
      </label>
      <label>{report.type === 'bug' ? 'What happened, and what did you expect?' : 'What should JobTracker do, and why?'}
        <textarea rows={7} value={report.details} maxLength={10000} onChange={e => change({ details: e.target.value })} onBlur={() => onKeep?.(report)} />
      </label>
    </fieldset>
    <p className="settings-hint">Anyone can read reports on GitHub, so leave out personal details.{info && ` Added below it: ${info.about}.`}</p>
    {signIn && <div className="report-code" role="status">
      <strong>Sign in to GitHub, just this once</strong>
      <p>Enter this code on the page that opens. The report is sent as soon as you have.</p>
      <code>{signIn.code}</code>
      <button type="button" className="primary-btn" onClick={() => void continueOnGitHub().catch(err => setError(callError(err)))}>Copy code and open GitHub</button>
    </div>}
    {error && <div className="assistant-error" role="alert">{error}</div>}
    {discarding ? <div className="bulk-actions report-discard" role="group" aria-labelledby="report-discard">
      <span id="report-discard">Discard this report?</span>
      <button type="button" className="clear-btn" autoFocus onClick={e => { e.currentTarget.form!.querySelector('textarea')!.focus(); setDiscarding(false); }}>Keep editing</button>
      <button type="button" className="clear-btn report-discard-btn" onClick={() => onCancel(report)}>Discard</button>
    </div> : <div className="bulk-actions">
      {!signIn && <button type="submit" className="primary-btn" disabled={!filled || !info || busy}>{busy ? 'Sending…' : info && !info.canSend ? 'Continue on GitHub' : 'Send'}</button>}
      <button type="button" className="clear-btn" disabled={busy && !signIn} onClick={cancel}>{signIn ? 'Cancel sign-in' : cancelLabel}</button>
      {error && info?.canSend && !busy && <button type="button" className="link-btn" disabled={!filled} onClick={openPage}>Open it on GitHub instead</button>}
    </div>}
  </form>;
}

/** Title bar → Report a bug or request a feature. */
export function ReportDialog({ onClose }: any) {
  const [sent, setSent] = useState<any>(undefined);
  return <div className="modal-backdrop">
    <div className="add-job-form report-dialog" role="dialog" aria-modal="true" aria-labelledby="report-title">
      <div className="form-title" id="report-title">{sent === undefined ? 'Report a bug or request a feature' : sent ? 'Thank you, your report was sent' : 'Finish on GitHub'}</div>
      {sent === undefined ? <ReportForm askDiscard onSent={setSent} onCancel={onClose} /> : <>
        <p>{sent ? <>It is number {sent.number} in JobTracker's list. <button type="button" className="link-btn" onClick={() => void desktop!.call('openWeb', { url: sent.url })}>View it on GitHub</button></>
          : 'The report is filled in on the page that opened in your browser. Sign in there if asked, then submit it.'}</p>
        <div className="form-actions"><button type="button" className="primary-btn" autoFocus onClick={onClose}>Close</button></div>
      </>}
    </div>
  </div>;
}
