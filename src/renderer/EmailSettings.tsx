import { useCallback, useEffect, useState } from 'react';
import { cancelOutlook, checkEmail, connectGmail, connectOutlook, disconnectEmail, fetchEmailSettings, saveEmailSettings } from './api';
import { desktop } from './desktop';
import ConfirmButton from './InlineConfirm';

// Settings → Email: the mailboxes JobTracker reads for employers' replies. Saves itself.

const PROVIDER = { gmail: 'Gmail', outlook: 'Outlook' };
const GOOGLE_PASSWORDS = 'https://myaccount.google.com/apppasswords';
const MICROSOFT_APPS = 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade';

const Web = ({ href, children }: any) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
const checkedAt = (iso) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Account({ account, busy, onRun, onReconnect }: any) {
  return <li className="provider-row">
    <div className="provider-head">
      <span className="provider-title">{account.address}</span>
      <span className="provider-status">{PROVIDER[account.provider]} · {account.checking ? 'Checking…'
        : account.last_checked_at ? `Checked ${checkedAt(account.last_checked_at)}` : 'Not checked yet'}</span>
    </div>
    {account.last_error && <p className="settings-warn">⚠ {account.last_error}{account.needs_sign_in ? ' Connect it again to go on.' : ' JobTracker will try again.'}</p>}
    <div className="settings-actions-inline">
      {account.needs_sign_in
        ? <button type="button" className="primary-btn" disabled={busy} onClick={() => onReconnect(account)}>Connect again</button>
        : <button type="button" className="clear-btn" disabled={busy || account.checking} onClick={() => onRun(() => checkEmail(account.id))}>Check now</button>}
      {!account.needs_sign_in && <button type="button" className="clear-btn" disabled={busy || account.checking} onClick={() => onRun(() => checkEmail(account.id, true))}
        title="For jobs you added after their emails came in">Check the last 30 days again</button>}
      <ConfirmButton className="clear-btn" disabled={busy} ask={`Stop monitoring ${account.address}? Its saved sign-in is removed. Emails already kept with your jobs stay.`}
        yes="Disconnect" no="Keep it" onConfirm={() => onRun(() => disconnectEmail(account.id))}>Disconnect</ConfirmButton>
    </div>
  </li>;
}

export default function EmailSettings({ personId, personName, aiReady, onOpenSection }: any) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState('');
  const [address, setAddress] = useState('');
  const [password, setPassword] = useState('');
  const [clientId, setClientId] = useState<string | null>(null);

  const load = useCallback(() => fetchEmailSettings(personId).then(setData).catch(err => setError(err.message)), [personId]);
  useEffect(() => {
    load();
    return desktop?.on('mail.changed', load);
  }, [load]);

  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  };
  const addGmail = async (e) => {
    e.preventDefault();
    if (!(await run(() => connectGmail(personId, address, password)))) return;
    setAdding('');
    setAddress('');
    setPassword('');
  };
  const addOutlook = async (e) => {
    e.preventDefault();
    await run(async () => {
      if (clientId !== null) await saveEmailSettings(personId, { microsoftClientId: clientId });
      await connectOutlook(personId);
    });
  };
  const reconnect = (account) => {
    setAdding(account.provider);
    if (account.provider === 'gmail') setAddress(account.address);
  };
  const signIn = data?.signIn;
  const adder = signIn ? 'outlook' : adding;

  return <section className="settings-section" aria-labelledby="settings-email-monitoring">
    <h2 id="settings-email-monitoring">Email</h2>
    <p className="settings-hint">
      JobTracker reads {personName ? `${personName}'s` : 'this person\'s'} mailbox for employers' replies and keeps them with the jobs they are about.
      A confirmation that an application arrived marks the job Applied. Anything else waits for you to verify it on the Emails page before the job's status changes.
      It never sends, changes or deletes email.
    </p>
    <p className="settings-hint">
      {aiReady
        ? 'Emails that look like they are about one of your tracked jobs are sent to your AI provider to be sorted. Other email stays on this computer.'
        : <>Without an AI provider, emails are sorted by their wording, which misses more of them. <button type="button" className="link-btn" onClick={() => onOpenSection?.('ai')}>Set one up</button></>}
    </p>
    {error && <div className="error-banner" role="alert">{error}</div>}
    {!data && !error && <div className="picker-empty">Loading…</div>}
    {data && <>
      {data.accounts.length > 0 && <ul className="provider-list">
        {data.accounts.map(a => <Account key={a.id} account={a} busy={busy} onRun={run} onReconnect={reconnect} />)}
      </ul>}
      {!adder && <div className="settings-actions-inline email-add">
        <button type="button" className={data.accounts.length ? 'clear-btn' : 'primary-btn'} onClick={() => setAdding('gmail')}>Connect Gmail</button>
        <button type="button" className={data.accounts.length ? 'clear-btn' : 'primary-btn'} onClick={() => setAdding('outlook')}>Connect Outlook</button>
      </div>}

      {adder === 'gmail' && <form className="email-connect" onSubmit={addGmail}>
        <h3 className="settings-subhead">Connect Gmail</h3>
        <ol className="provider-steps">
          <li>Turn on 2-Step Verification for the Google account, if it is off.</li>
          <li>Create an <Web href={GOOGLE_PASSWORDS}>app password</Web> named JobTracker.</li>
          <li>Paste it here. It isn't your normal password, and you can delete it there at any time.</li>
        </ol>
        <label className="provider-field"><span>Gmail address</span>
          <input type="email" required value={address} onChange={e => setAddress(e.target.value)} autoComplete="off" /></label>
        <label className="provider-field"><span>App password</span>
          <input type="password" required value={password} onChange={e => setPassword(e.target.value)} autoComplete="off" placeholder="16 letters" /></label>
        <div className="settings-actions-inline">
          <button type="submit" className="primary-btn" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
          <button type="button" className="clear-btn" disabled={busy} onClick={() => { setAdding(''); setPassword(''); setError(''); }}>Cancel</button>
        </div>
      </form>}

      {adder === 'outlook' && <form className="email-connect" onSubmit={addOutlook}>
        <h3 className="settings-subhead">Connect Outlook</h3>
        {signIn?.status === 'waiting' ? <>
          <p>Open <Web href={signIn.url}>{signIn.url.replace(/^https?:\/\/(www\.)?/, '')}</Web>, enter this code and sign in with the mailbox's Microsoft account:</p>
          <p className="email-code"><code>{signIn.userCode}</code>
            <button type="button" className="clear-btn" onClick={() => navigator.clipboard.writeText(signIn.userCode)}>Copy code</button></p>
          <p role="status">Waiting for you to sign in…</p>
        </> : <>
          {signIn?.status === 'failed' && <p className="settings-warn" role="alert">⚠ {signIn.error}</p>}
          <label className="provider-field"><span>Microsoft application (client) ID</span>
            <input required value={clientId ?? data.microsoftClientId} onChange={e => setClientId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="00000000-0000-0000-0000-000000000000" /></label>
          <details open={!data.microsoftClientId}>
            <summary>How to get one (once, for everyone in JobTracker)</summary>
            <ol className="provider-steps">
              <li>In <Web href={MICROSOFT_APPS}>Microsoft Entra → App registrations</Web>, choose New registration and name it JobTracker.</li>
              <li>Under Supported account types, choose any organizational directory and personal Microsoft accounts. Register it.</li>
              <li>Under Authentication, set Allow public client flows to Yes and save.</li>
              <li>Copy the Application (client) ID from the Overview page. It isn't a secret.</li>
            </ol>
          </details>
        </>}
        <div className="settings-actions-inline">
          {signIn?.status !== 'waiting' && <button type="submit" className="primary-btn" disabled={busy}>{busy ? 'Starting…' : 'Sign in to Microsoft'}</button>}
          <button type="button" className="clear-btn" onClick={() => { setAdding(''); run(cancelOutlook); }}>Cancel</button>
        </div>
      </form>}

      {data.accounts.length > 0 && <div className="settings-row">
        <label htmlFor="settings-email-minutes">Check for new email</label>
        <div className="settings-field">
          <select id="settings-email-minutes" value={data.minutes} onChange={e => run(() => saveEmailSettings(personId, { minutes: Number(e.target.value) }))}>
            {data.minuteChoices.map(m => <option key={m} value={m}>{m === 60 ? 'Every hour' : `Every ${m} minutes`}</option>)}
          </select>
          <span className="settings-hint">While JobTracker is open or in the tray. Email that comes in while it is closed is read the next time it runs.</span>
        </div>
      </div>}
    </>}
  </section>;
}
