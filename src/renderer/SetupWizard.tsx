import { useEffect, useRef, useState } from 'react';
import { checkResume, draftFromResume, fetchProviders, fetchSettings, importData, runSearchNow, saveProviderKey, saveProviders, saveSettings, saveSetup } from './api';
import { isValidEmail } from './chrome';
import { desktop } from './desktop';
import { MUST_HAVES, SETUP_STEPS, WIZARD_FIELDS, addLine, applyDraft, realName, scheduleLabel, type WizardField, type WizardFields } from './setup';

const FINISH = SETUP_STEPS.length - 1;
// Subscriptions first: most people have one, and it needs no key.
const PROVIDER_ORDER = ['claude-code', 'codex', 'anthropic', 'openai'];
const KEY_URLS = { anthropic: 'https://console.anthropic.com/settings/keys', openai: 'https://platform.openai.com/api-keys' };
const tray = desktop?.platform === 'darwin' ? 'menu bar' : 'tray';

const pickFields = (s): WizardFields => Object.fromEntries(WIZARD_FIELDS.map(k => [k, s[k] ?? ''])) as WizardFields;

function ProviderOption({ row, selected, onSelect, onKey }) {
  const [key, setKey] = useState('');
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const st = row.status;
  const keyUrl = KEY_URLS[row.id];
  const save = async () => {
    if (!key.trim() || saving) return;
    setSaving(true);
    try { if (await onKey(row.id, key)) setKey(''); else input.current?.focus(); } finally { setSaving(false); }
  };
  return (
    <div className={`setup-provider${selected ? ' on' : ''}`}>
      <label>
        <input type="radio" name="setup-provider" checked={selected} onChange={() => onSelect(row.id)} />
        <span>{row.title}</span>
        <span className={st?.ready ? 'settings-ok' : 'setup-hint'}>{!row.enabled ? 'Off' : !st ? 'Checking…' : st.ready ? `✓ ${st.detail}` : st.detail}</span>
      </label>
      {selected && st && !st.ready && (
        <div className="setup-fix">
          {st.installSteps && (
            <>
              <ol className="provider-steps">{st.installSteps.map(x => <li key={x}>{x}</li>)}</ol>
              <a href={st.installUrl} target="_blank" rel="noreferrer">{st.installUrl}</a>
            </>
          )}
          {keyUrl && (
            <>
              <div className="setup-key">
                <input ref={input} type="password" autoComplete="off" placeholder="Paste a key" aria-label={row.title} value={key}
                  onChange={e => setKey(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />
                <button type="button" className="clear-btn" disabled={!key.trim() || saving} onClick={save}>{saving ? 'Checking…' : 'Save key'}</button>
              </div>
              <span className="setup-hint">Stored encrypted on this computer. The provider bills you for what you use. Get a key at <a href={keyUrl} target="_blank" rel="noreferrer">{keyUrl.replace('https://', '')}</a>.</span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The setup wizard: a full-window page shown on first run (src/core/setup.ts decides) and from
 * Settings → App → Run setup again. Every way off a step except Skip saves it, so closing the app
 * midway loses at most the step on screen. onDone(view) leaves it.
 */
export default function SetupWizard({ personId, firstRun, startStep, onDone }: { personId: number; firstRun: boolean; startStep: number; onDone: (view: 'jobs' | 'searches') => void }) {
  const [step, setStep] = useState(startStep);
  const [seen, setSeen] = useState(firstRun ? startStep : FINISH);
  // The saved settings; the inputs below hold the edits until a step is left.
  const [settings, setSettings] = useState<any>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [resume, setResume] = useState('');
  const [resumeError, setResumeError] = useState('');
  const [fields, setFields] = useState<WizardFields>({ search_profile: '', search_roles: '', search_requirements: '' });
  const [schedule, setSchedule] = useState(false);
  const [wantDraft, setWantDraft] = useState(true);
  const [draft, setDraft] = useState<{ status: 'idle' | 'busy' | 'done' | 'failed'; error?: string }>({ status: 'idle' });
  const [ai, setAi] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const touched = useRef(new Set<string>());
  // Bumped to drop a draft that is still running when its step is left.
  const draftRun = useRef(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const mustHaves = useRef<HTMLTextAreaElement>(null);

  const load = (s) => {
    setSettings(s);
    setName(realName(s.person_name));
    setEmail(s.email);
    setResume(s.resume_path);
    setFields(pickFields(s));
  };
  useEffect(() => { fetchSettings(personId).then(s => { load(s); setSchedule(s.search_enabled); }).catch(err => setError(err.message)); }, [personId]);
  useEffect(() => () => { draftRun.current++; }, []);

  const loadAi = async (fresh: boolean) => {
    setChecking(true);
    try {
      const s = await fetchProviders(fresh);
      setAi(s);
      setProvider(p => p || s.active || PROVIDER_ORDER[0]);
    } catch (err) {
      setError(err.message);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => { loadAi(false); }, []);
  // Coming back from installing or signing in somewhere else re-reads the statuses.
  useEffect(() => {
    if (step !== 1) return;
    const onFocus = () => loadAi(true);
    window.addEventListener('focus', onFocus);
    // Sign in to Claude in the title bar works here too.
    const off = desktop?.on('claude.signIn', () => loadAi(false));
    return () => { window.removeEventListener('focus', onFocus); off?.(); };
  }, [step]);
  // A new step is read out from its heading; Welcome starts in the name box.
  useEffect(() => { if (settings && step > 0) heading.current?.focus(); }, [step, !settings]);

  const rows = PROVIDER_ORDER.map(id => ai?.providers.find(p => p.id === id)).filter(Boolean);
  const active = rows.find(r => r.id === ai?.active);
  const aiReady = Boolean(active);

  /** Puts a provider first in the list, on. */
  const promote = async (state, id) => {
    const row = state.providers.find(r => r.id === id);
    setAi(await saveProviders([{ ...row, enabled: true }, ...state.providers.filter(r => r.id !== id)].map(r => ({ id: r.id, enabled: r.enabled, model: r.model }))));
  };
  const chooseProvider = (id) => {
    setProvider(id);
    const row = ai.providers.find(r => r.id === id);
    if (!row.enabled || row.status?.ready) promote(ai, id).catch(err => setError(err.message));
  };
  // The chosen provider became ready (signed in, or a key saved): use it.
  useEffect(() => {
    const row = ai?.providers.find(r => r.id === provider);
    if (row?.status?.ready && ai.active !== provider) promote(ai, provider).catch(err => setError(err.message));
  }, [ai]);
  const saveKey = async (id, key) => {
    try {
      const s = await saveProviderKey(id, key);
      setAi(s);
      setError('');
      return Boolean(s.providers.find(r => r.id === id)?.status?.ready);
    } catch (err) {
      setError(err.message);
      return false;
    }
  };

  const chooseResume = async (path) => {
    if (!path) return;
    setResumeError('');
    try {
      const { problem } = await checkResume(path);
      if (problem) setResumeError(problem);
      else setResume(path);
    } catch (err) {
      setResumeError(err.message);
    }
  };
  const browseResume = async () => chooseResume(await desktop?.call('pickFile', {
    title: 'Choose your resume',
    filters: [{ name: 'Resume', extensions: ['pdf', 'docx', 'md', 'markdown', 'txt', 'html', 'htm'] }]
  }));

  const startDraft = async () => {
    const run = ++draftRun.current;
    setDraft({ status: 'busy' });
    try {
      const r = await draftFromResume(personId);
      if (run !== draftRun.current) return;
      setFields(f => applyDraft(f, r.fields, touched.current));
      setDraft({ status: 'done' });
    } catch (err) {
      if (run === draftRun.current) setDraft({ status: 'failed', error: err.message });
    }
  };
  const editField = (key: WizardField, value: string) => {
    touched.current.add(key);
    setFields(f => ({ ...f, [key]: value }));
  };

  const problem = step === 0 && !name.trim() ? 'Enter your name.'
    : step === 0 && !isValidEmail(email) ? 'Enter a valid email address, or leave it blank.' : '';

  /** What this step would save, or null when nothing changed. */
  const stepChanges = () => {
    const edits = step === 0 ? { name: name.trim(), email: email.trim() } : step === 2 ? { resume_path: resume } : step === 3 ? fields : {};
    const now = { ...settings, name: settings.person_name };
    const changed = Object.entries(edits).filter(([k, v]) => v !== now[k]);
    return changed.length ? Object.fromEntries(changed) : null;
  };

  const go = async (to: number, save = true) => {
    if (busy || !settings) return;
    setError('');
    if (problem && to > step) return setError(problem);
    setBusy(true);
    try {
      let saved = settings;
      const changes = save && !problem ? stepChanges() : null;
      if (changes) saved = await saveSettings(personId, changes);
      // Skip puts the step back to what is saved.
      if (changes || !save) load(saved);
      if (firstRun) await saveSetup({ step: to });
      draftRun.current++;
      if (draft.status === 'busy') setDraft({ status: 'idle' });
      const draftNow = save && step === 2 && to === 3 && wantDraft && aiReady && saved.resume_path && draft.status !== 'done' && (!saved.search_profile || !saved.search_roles);
      setStep(to);
      setSeen(s => Math.max(s, to));
      if (draftNow) startDraft();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const leave = async (view: 'jobs' | 'searches') => {
    setBusy(true);
    setError('');
    try {
      if (step === FINISH && canSearch && schedule !== settings.search_enabled) {
        setSettings(await saveSettings(personId, { search_enabled: schedule, search_schedule: settings.search_schedule }));
      }
      if (view === 'searches') await runSearchNow(personId);
      if (firstRun) await saveSetup({ status: 'done' });
      onDone(view);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setError('');
    setBusy(true);
    try {
      const r = await importData();
      if (!r.restarting) setBusy(false);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const canSearch = aiReady && settings && !settings.search_blocker;
  const hasSearch = settings && !settings.search_blocker;
  const complete = [Boolean(settings && realName(settings.person_name)), aiReady, Boolean(settings?.resume_path), Boolean(hasSearch), false];
  const fileName = (p) => p.split(/[\\/]/).pop();
  const title = (text) => <h1 ref={heading} tabIndex={-1}>{text}</h1>;

  const area = (key: WizardField, label, rowsCount, placeholder) => (
    <div className="setup-field">
      <label htmlFor={`setup-${key}`}>{label}</label>
      <textarea id={`setup-${key}`} ref={key === 'search_requirements' ? mustHaves : undefined} rows={rowsCount} placeholder={placeholder}
        value={fields[key]} onChange={e => editField(key, e.target.value)} />
    </div>
  );

  let body: any = null;
  if (settings && step === 0) {
    body = (
      <>
        {title('Welcome to JobTracker')}
        <p>A few questions and JobTracker can find jobs for you, track them, and write your resume and cover letter for each one.</p>
        <label className="setup-field">Your name<input autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="setup-field">Email (optional)<input type="email" value={email} onChange={e => { setEmail(e.target.value); setError(''); }} />
          <span className="setup-hint">Where to address the digest of jobs you're interested in.</span></label>
        <p className="setup-hint">Tracking jobs for someone else too? Add them later from the person menu.</p>
        {firstRun && (
          <div>
            <button type="button" className="link-btn" disabled={busy} onClick={handleImport}>I already have JobTracker data…</button>
            <p className="setup-hint">Choose its data folder. JobTracker restarts to import it.</p>
          </div>
        )}
      </>
    );
  } else if (settings && step === 1) {
    body = (
      <>
        {title('Choose your AI')}
        <p>JobTracker uses it to search for jobs, research companies and write documents. You can use a subscription you already have.</p>
        {ai && !aiReady && <p className="setup-notice">Without AI, JobTracker can't search for jobs, write documents or research companies. You can still add and track jobs yourself.</p>}
        <button type="button" className="link-btn setup-start" disabled={checking} onClick={() => loadAi(true)}>{checking ? 'Checking…' : 'Check again'}</button>
        <div className="setup-providers" role="radiogroup" aria-label="AI provider">
          {rows.map(row => <ProviderOption key={row.id} row={row} selected={provider === row.id} onSelect={chooseProvider} onKey={saveKey} />)}
        </div>
        <p className="setup-hint">What you send to the AI, including your resume, goes to the provider you choose.</p>
      </>
    );
  } else if (settings && step === 2) {
    body = (
      <>
        {title('Add your resume')}
        <p>Your tailored resumes and cover letters are written from this one, and never claim anything that isn't in it.</p>
        <div className="setup-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) chooseResume(desktop?.pathForFile(f)); }}>
          <span title={resume || undefined}>{resume ? <span className="settings-ok">✓ {fileName(resume)}</span> : 'Drop your resume here, or'}</span>
          <button type="button" className="clear-btn" onClick={browseResume}>{resume ? 'Choose another…' : 'Choose file…'}</button>
          <span className="setup-hint">PDF, Word, Markdown or plain text</span>
        </div>
        {resumeError && <div className="error-banner" role="alert">{resumeError}</div>}
        {resume && aiReady && (!settings.search_profile || !settings.search_roles) && (
          <label className="setup-check"><input type="checkbox" checked={wantDraft} onChange={e => setWantDraft(e.target.checked)} />
            <span>Draft my job search from this resume<span className="setup-hint">{active.title} reads it and suggests what to look for. You check it next.</span></span></label>
        )}
        <p className="setup-hint">JobTracker reads this file where it is. If you move it, choose it again in Settings.</p>
      </>
    );
  } else if (settings && step === 3) {
    const canDraft = aiReady && settings.resume_path && (!fields.search_profile.trim() || !fields.search_roles.trim());
    body = (
      <>
        {title('What are you looking for?')}
        <div role="status">
          {draft.status === 'busy' ? 'Reading your resume… You can start on your must-haves.'
            : draft.status === 'failed' ? <p className="setup-notice">Couldn't draft from your resume: {draft.error} <button type="button" className="link-btn" onClick={startDraft}>Try again</button>, or fill these in yourself.</p>
            : draft.status === 'done' ? <span className="settings-ok">Drafted from your resume. Check it before you go on.</span>
            : <>Your searches use this to pick jobs and explain why they fit. {canDraft && <button type="button" className="link-btn" onClick={() => { touched.current.clear(); startDraft(); }}>Draft from my resume</button>}</>}
        </div>
        {area('search_profile', 'About you', 5, 'Your background, location, education and skills')}
        {area('search_roles', 'Roles to look for', 4, 'Most important first')}
        {area('search_requirements', 'Must-haves', 4, 'What every job must have, one per line')}
        <div className="setup-chips">
          {Object.entries(MUST_HAVES).map(([label, line]) => (
            <button type="button" key={label} onClick={() => {
              editField('search_requirements', addLine(fields.search_requirements, line));
              // After the new value renders, so typing goes on at its end.
              requestAnimationFrame(() => { const el = mustHaves.current; el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); });
            }}>+ {label}</button>
          ))}
        </div>
        <p className="setup-hint">Settings has more: industries and what to avoid. Star a company in Companies to have every search check it first.</p>
      </>
    );
  } else if (settings) {
    const summary = [
      { label: 'AI', value: active?.title, step: 1 },
      { label: 'Resume', value: settings.resume_path && fileName(settings.resume_path), step: 2 },
      { label: 'Job search', value: hasSearch && (settings.search_requirements.trim() ? 'Must-haves set' : 'No must-haves yet'), step: 3 },
    ];
    body = (
      <>
        {title(`${canSearch ? "You're ready" : 'Almost there'}, ${realName(settings.person_name) || 'there'}`)}
        <div className="setup-summary">
          {summary.map(r => (
            <div key={r.label}><span className="setup-hint">{r.label}</span><span>{r.value ? `✓ ${r.value}` : 'Not set up'}</span>
              <button type="button" className="link-btn" aria-label={`${r.value ? 'Change' : 'Set up'} ${r.label}`} onClick={() => go(r.step)}>{r.value ? 'Change' : 'Set up'}</button></div>
          ))}
        </div>
        {canSearch ? (
          <>
            <label className="setup-check"><input type="checkbox" checked={schedule} onChange={e => setSchedule(e.target.checked)} />
              <span>Search automatically {scheduleLabel(settings.search_schedule)}<span className="setup-hint">Runs while JobTracker is open. With this on, closing the window keeps JobTracker in the {tray}.</span></span></label>
            <p className="setup-hint">A search adds up to {settings.search_max_jobs} jobs and can take up to {settings.search_max_minutes} minutes. It uses your {active.title}.</p>
          </>
        ) : (
          <p className="setup-notice">{!aiReady ? 'Job searches need an AI provider. You can add jobs yourself in the meantime.' : 'A job search needs something in About you or Must-haves.'}</p>
        )}
        <p className="setup-hint">Later, in Settings: connect Claude to your jobs, choose a documents folder, or run searches while JobTracker is closed.</p>
      </>
    );
  }

  const noAi = step === 1 && ai && !aiReady;
  return (
    <div className="setup">
      <nav className="setup-nav" aria-label="Setup steps">
        <h2>Set up</h2>
        <ol>
          {SETUP_STEPS.map((label, i) => {
            const passed = i < seen && i !== step;
            return (
              <li key={label}>
                <button type="button" aria-current={i === step ? 'step' : undefined} disabled={i > seen || busy} onClick={() => i !== step && go(i)}
                  aria-label={passed ? `${label}, ${complete[i] ? 'done' : 'not set up'}` : undefined}>
                  <span className={`setup-dot${passed && complete[i] ? ' ok' : ''}`} aria-hidden="true">{passed ? (complete[i] ? '✓' : '–') : i + 1}</span>{label}
                </button>
              </li>
            );
          })}
        </ol>
        {step < FINISH && <button type="button" className="link-btn setup-skip" disabled={busy} onClick={() => leave('jobs')}>{firstRun ? 'Skip setup' : 'Close setup'}</button>}
      </nav>
      <form className="setup-pane" noValidate onSubmit={e => { e.preventDefault(); if (step < FINISH) go(step + 1); }}>
        <div className="setup-scroll" key={step}>
          <div className="setup-body">
            {error && <div className="error-banner" role="alert">{error}</div>}
            {body}
          </div>
        </div>
        <footer>
          {step > 0 && <button type="button" className="clear-btn" disabled={busy} onClick={() => go(step - 1)}>Back</button>}
          <span className="setup-gap" />
          {step > 0 && step < FINISH && !noAi && <button type="button" className="link-btn" disabled={busy} onClick={() => go(step + 1, false)}>Skip this step</button>}
          {step < FINISH && (
            <button type="submit" className="primary-btn" disabled={busy || !settings || (step === 0 && !name.trim()) || (step === 2 && !resume)}>{noAi ? 'Continue without AI' : 'Next'}</button>
          )}
          {step === FINISH && <button type="button" className={canSearch ? 'clear-btn' : 'primary-btn'} disabled={busy || !settings} onClick={() => leave('jobs')}>Open JobTracker</button>}
          {step === FINISH && canSearch && <button type="button" className="primary-btn" disabled={busy} onClick={() => leave('searches')}>{busy ? 'Starting…' : 'Find my first jobs'}</button>}
        </footer>
      </form>
    </div>
  );
}
