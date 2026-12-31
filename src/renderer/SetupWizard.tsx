import { useEffect, useRef, useState } from 'react';
import { addPerson, checkResume, fetchProviders, fetchSettings, importData, runSearchNow, saveProviderKey, saveProviders, saveSettings, saveSetup } from './api';
import { isValidEmail } from './chrome';
import { desktop } from './desktop';
import { COVER_LETTER_FIELD, SEARCH_FIELDS } from '../shared/search-fields';
import { searchValuesFrom } from './SearchSettings';
import SearchWizard, { FIRST_QUESTION, REVIEW } from './SearchWizard';
import { PERSON_STEPS, SETUP_STEPS, realName, scheduleLabel } from './setup';
import { InlineConfirm } from './InlineConfirm';

// What the Name step shows before the person exists.
const NOBODY = { person_name: '', email: '', resume_path: '' };
// Subscriptions first: most people have one, and it needs no key.
const PROVIDER_ORDER = ['claude-code', 'codex', 'anthropic', 'openai'];
const KEY_URLS = { anthropic: 'https://console.anthropic.com/settings/keys', openai: 'https://platform.openai.com/api-keys' };
const tray = desktop?.platform === 'darwin' ? 'menu bar' : 'tray';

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
 * midway loses at most the step on screen. onDone(view) leaves it, with no view when nobody was added.
 *
 * With newPerson it asks only what belongs to a person, for one more person to track jobs for.
 * personId is null until leaving the Name step adds them, which onAdded reports.
 */
export default function SetupWizard({ personId, firstRun = false, newPerson = false, startStep, onAdded, onDone }: { personId: number | null; firstRun?: boolean; newPerson?: boolean; startStep: number; onAdded?: (id: number) => void; onDone: (view?: 'jobs' | 'searches') => void }) {
  const steps = newPerson ? PERSON_STEPS : SETUP_STEPS;
  const SEARCH = steps.indexOf('Job search');
  const FINISH = steps.length - 1;
  const [id, setId] = useState(personId);
  const [step, setStep] = useState(startStep);
  const at = steps[step];
  const [seen, setSeen] = useState(firstRun || personId == null ? startStep : FINISH);
  // The saved settings; the inputs below hold the edits until a step is left.
  const [settings, setSettings] = useState<any>(personId == null ? NOBODY : null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [resume, setResume] = useState('');
  const [resumeError, setResumeError] = useState('');
  const [preferredName, setPreferredName] = useState('');
  const [answersPath, setAnswersPath] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [search, setSearch] = useState<any>(null);
  const [schedule, setSchedule] = useState(false);
  const [wantDraft, setWantDraft] = useState(true);
  // The resume already read, so going back a step and on again doesn't read it twice.
  const draftedFrom = useRef('');
  // How the job search questions open: at the first one, or at the answers when coming back to them.
  const [searchStart, setSearchStart] = useState({ at: FIRST_QUESTION, draft: false });
  const [ai, setAi] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [provider, setProvider] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const load = (s) => {
    setSettings(s);
    setName(realName(s.person_name));
    setEmail(s.email);
    setResume(s.resume_path);
    setPreferredName(s.preferred_name);
    setAnswersPath(s.answers_path);
    setCoverLetter(s.cover_letter_instructions);
    setSearch(searchValuesFrom(s));
  };
  useEffect(() => { if (personId != null) fetchSettings(personId).then(s => { load(s); setSchedule(s.search_enabled); }).catch(err => setError(err.message)); }, [personId]);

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
    if (at !== 'AI') return;
    const onFocus = () => loadAi(true);
    window.addEventListener('focus', onFocus);
    // Sign in to Claude in the title bar works here too.
    const off = desktop?.on('claude.signIn', () => loadAi(false));
    return () => { window.removeEventListener('focus', onFocus); off?.(); };
  }, [step]);
  // A new step is read out from its heading; Welcome starts in the name box.
  useEffect(() => { if (settings && step > 0 && step !== SEARCH) heading.current?.focus(); }, [step, !settings]);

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

  const browseAnswers = async () => {
    const picked = await desktop?.call('pickFile', {
      title: 'Choose the standard application answers file',
      filters: [{ name: 'Markdown or text', extensions: ['md', 'txt'] }]
    });
    if (picked) setAnswersPath(picked);
  };

  const problem = step === 0 && !name.trim() ? 'Enter your name.'
    : step === 0 && !isValidEmail(email) ? 'Enter a valid email address, or leave it blank.' : '';

  const searchAnswers = () => Object.fromEntries([...SEARCH_FIELDS.map(f => f.key), 'search_criteria'].map(k => [k, search[k]]));

  /** What this step would save, or null when nothing changed. */
  const stepChanges = (saved) => {
    const edits = step === 0 ? { name: name.trim(), email: email.trim() } : at === 'Resume' ? { resume_path: resume } : step === SEARCH ? searchAnswers()
      : at === 'Applying' ? { answers_path: answersPath, preferred_name: preferredName.trim(), cover_letter_instructions: coverLetter.trim() } : {};
    const now = { ...saved, name: saved.person_name };
    const changed = Object.entries(edits).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(now[k]));
    return changed.length ? Object.fromEntries(changed) : null;
  };

  const go = async (to: number, save = true) => {
    if (busy || !settings) return;
    setError('');
    if (problem && to > step) return setError(problem);
    setBusy(true);
    try {
      let saved = settings;
      let person = id;
      if (person == null) {
        person = (await addPerson(name.trim())).id as number;
        setId(person);
        onAdded?.(person);
        saved = await fetchSettings(person);
      }
      const changes = save && !problem ? stepChanges(saved) : null;
      if (changes) saved = await saveSettings(person, changes);
      // Skip puts the step back to what is saved.
      if (changes || !save || id == null) load(saved);
      if (firstRun) await saveSetup({ step: to });
      if (to === SEARCH) {
        const draft = save && at === 'Resume' && wantDraft && aiReady && Boolean(saved.resume_path) && draftedFrom.current !== saved.resume_path;
        if (draft) draftedFrom.current = saved.resume_path;
        setSearchStart({
          at: step > SEARCH && !saved.search_blocker ? REVIEW : FIRST_QUESTION,
          draft,
        });
      }
      setStep(to);
      setSeen(s => Math.max(s, to));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  /** Saves the job search answers so far. The inputs stay as they are, since a draft may be landing. */
  const saveSearch = async () => {
    setError('');
    setBusy(true);
    try {
      setSettings(await saveSettings(id, searchAnswers()));
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const leave = async (view: 'jobs' | 'searches') => {
    setBusy(true);
    setError('');
    try {
      if (step === FINISH && canSearch && schedule !== settings.search_enabled) {
        setSettings(await saveSettings(id, { search_enabled: schedule, search_schedule: settings.search_schedule }));
      }
      if (view === 'searches') await runSearchNow(id);
      if (firstRun) await saveSetup({ status: 'done' });
      onDone(view);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const [importFrom, setImportFrom] = useState(''); // a chosen folder that would replace data, waiting for a yes
  const handleImport = async (confirmed?: string) => {
    setError('');
    setImportFrom('');
    setBusy(true);
    try {
      const r = await importData(confirmed);
      if (r.confirm) setImportFrom(r.confirm);
      if (!r.restarting) setBusy(false);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const canSearch = aiReady && settings && !settings.search_blocker;
  const hasSearch = settings && !settings.search_blocker;
  const named = Boolean(settings && realName(settings.person_name));
  const hasApplying = Boolean(settings?.answers_path || settings?.preferred_name || settings?.cover_letter_instructions);
  const complete = { Welcome: named, Name: named, AI: aiReady, Resume: Boolean(settings?.resume_path), 'Job search': Boolean(hasSearch), Applying: hasApplying, Finish: false };
  const fileName = (p) => p.split(/[\\/]/).pop();
  const title = (text) => <h1 ref={heading} tabIndex={-1}>{text}</h1>;

  let body: any = null;
  if (settings && at === 'Name') {
    body = (
      <>
        {title('Who are you adding?')}
        <p>They get their own jobs, resume and searches. The next questions are the ones you answered about yourself, so answer them as this person.</p>
        <label className="setup-field">Name<input autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="setup-field">Email (optional)<input type="email" value={email} onChange={e => { setEmail(e.target.value); setError(''); }} />
          <span className="setup-hint">Where to address the digest of jobs they're interested in.</span></label>
      </>
    );
  } else if (settings && at === 'Welcome') {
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
            <button type="button" className="link-btn" disabled={busy} onClick={() => handleImport()}>I already have JobTracker data…</button>
            <p className="setup-hint">Choose its data folder. JobTracker restarts to import it.</p>
            {importFrom && <InlineConfirm ask={`Replace JobTracker's data with ${importFrom}? The current database is kept in data\\backups. JobTracker restarts to import.`}
              yes="Import and restart" no="Cancel" disabled={busy} onNo={() => setImportFrom('')} onYes={() => handleImport(importFrom)} />}
          </div>
        )}
      </>
    );
  } else if (settings && at === 'AI') {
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
  } else if (settings && at === 'Resume') {
    body = (
      <>
        {title(newPerson ? 'Add their resume' : 'Add your resume')}
        <p>{newPerson ? 'Their' : 'Your'} tailored resumes and cover letters are written from this one, and never claim anything that isn't in it.</p>
        <div className="setup-drop" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) chooseResume(desktop?.pathForFile(f)); }}>
          <span title={resume || undefined}>{resume ? <span className="settings-ok">✓ {fileName(resume)}</span> : `Drop ${newPerson ? 'their' : 'your'} resume here, or`}</span>
          <button type="button" className="clear-btn" onClick={browseResume}>{resume ? 'Choose another…' : 'Choose file…'}</button>
          <span className="setup-hint">PDF, Word, Markdown or plain text</span>
        </div>
        {resumeError && <div className="error-banner" role="alert">{resumeError}</div>}
        {resume && aiReady && draftedFrom.current !== resume && (
          <label className="setup-check"><input type="checkbox" checked={wantDraft} onChange={e => setWantDraft(e.target.checked)} />
            <span>Draft {newPerson ? 'their' : 'my'} job search from this resume<span className="setup-hint">{active.title} reads it and suggests answers to the next questions, for you to check. Answers you already have stay until you change them. Searches never get the resume itself.</span></span></label>
        )}
        <p className="setup-hint">JobTracker reads this file where it is. If you move it, choose it again in Settings.</p>
      </>
    );
  } else if (settings && at === 'Applying') {
    body = (
      <>
        {title('Applying for jobs')}
        <p>Used when Claude fills in their applications and writes their cover letters. All of it is optional.</p>
        <div className="setup-field">Standard application answers
          <div className="q-line">
            <span title={answersPath || undefined}>{answersPath ? <span className="settings-ok">✓ {fileName(answersPath)}</span> : 'No file chosen.'}</span>
            <button type="button" className="clear-btn" onClick={browseAnswers}>{answersPath ? 'Choose another…' : 'Choose file…'}</button>
            {answersPath && <button type="button" className="link-btn" onClick={() => setAnswersPath('')}>Don't use this file</button>}
          </div>
          <span className="setup-hint">The answers they give on application forms, as Markdown or text. {!answersPath && (settings.answers_exists && !settings.answers_path
            ? `Without a choice, JobTracker uses the one already at ${settings.answers_path_default}. If that is someone else's, choose another.`
            : "Without one, JobTracker starts a blank file for them when they first apply.")}</span>
        </div>
        <label className="setup-field">Preferred name (optional)<input value={preferredName} onChange={e => setPreferredName(e.target.value)} />
          <span className="setup-hint">How they sign cover letters. Left blank, it's the name on their resume.</span></label>
        <label className="setup-field">{COVER_LETTER_FIELD.label} (optional)<textarea rows={4} value={coverLetter} onChange={e => setCoverLetter(e.target.value)} />
          <span className="setup-hint">{COVER_LETTER_FIELD.hint}</span></label>
      </>
    );
  } else if (settings) {
    const summary = [
      { label: 'AI', value: active?.title },
      { label: 'Resume', value: settings.resume_path && fileName(settings.resume_path) },
      { label: 'Job search', value: hasSearch && 'Set up' },
      { label: 'Applying', value: hasApplying && 'Set up' },
    ].map(r => ({ ...r, step: steps.findIndex(s => s === r.label) })).filter(r => r.step >= 0);
    body = (
      <>
        {title(newPerson ? `${realName(settings.person_name)} is ${canSearch ? 'ready' : 'added'}` : `${canSearch ? "You're ready" : 'Almost there'}, ${realName(settings.person_name) || 'there'}`)}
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
          <p className="setup-notice">{!aiReady ? `Job searches need an AI provider. ${newPerson ? 'Set one up in Settings → AI. ' : ''}You can add jobs yourself in the meantime.` : `A job search needs to know something about ${newPerson ? 'them or the job they' : 'you or the job you'} want.`}</p>
        )}
        <p className="setup-hint">Later, in Settings: {newPerson ? 'connect their email' : 'connect Claude to your jobs'}, choose a documents folder, or run searches while JobTracker is closed.</p>
      </>
    );
  }

  const noAi = at === 'AI' && ai && !aiReady;
  return (
    <div className="setup">
      <nav className="setup-nav" aria-label="Setup steps">
        <h2>{newPerson ? 'New person' : 'Set up'}</h2>
        <ol>
          {steps.map((label, i) => {
            const passed = i < seen && i !== step;
            return (
              <li key={label}>
                <button type="button" aria-current={i === step ? 'step' : undefined} disabled={i > seen || busy} onClick={() => i !== step && go(i)}
                  aria-label={passed ? `${label}, ${complete[label] ? 'done' : 'not set up'}` : undefined}>
                  <span className={`setup-dot${passed && complete[label] ? ' ok' : ''}`} aria-hidden="true">{passed ? (complete[label] ? '✓' : '–') : i + 1}</span>{label}
                </button>
              </li>
            );
          })}
        </ol>
        {step < FINISH && <button type="button" className="link-btn setup-skip" disabled={busy} onClick={() => (id == null ? onDone() : leave('jobs'))}>{id == null ? 'Cancel' : firstRun ? 'Skip setup' : 'Close setup'}</button>}
      </nav>
      {settings && id != null && step === SEARCH ? (
        <SearchWizard
          personId={id}
          value={search}
          onChange={setSearch}
          start={searchStart.at}
          autoDraft={searchStart.draft}
          aiReady={aiReady}
          resumePath={settings.resume_path}
          onNext={saveSearch}
          onBack={() => go(SEARCH - 1)}
          onFinish={() => go(SEARCH + 1)}
          finishLabel="Next"
          onClose={() => go(SEARCH + 1, false)}
          closeLabel="Skip the rest"
          busy={busy}
          error={error}
        />
      ) : (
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
              <button type="submit" className="primary-btn" disabled={busy || !settings || (step === 0 && !name.trim()) || (at === 'Resume' && !resume)}>{noAi ? 'Continue without AI' : 'Next'}</button>
            )}
            {step === FINISH && <button type="button" className={canSearch ? 'clear-btn' : 'primary-btn'} disabled={busy || !settings} onClick={() => leave('jobs')}>Open JobTracker</button>}
            {step === FINISH && canSearch && <button type="button" className="primary-btn" disabled={busy} onClick={() => leave('searches')}>{busy ? 'Starting…' : newPerson ? 'Find their first jobs' : 'Find my first jobs'}</button>}
          </footer>
        </form>
      )}
    </div>
  );
}
