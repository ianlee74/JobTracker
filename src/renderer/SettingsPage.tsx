import { useEffect, useRef, useState } from 'react';
import { checkResume, fetchSettings, saveSettings } from './api';
import { desktop } from './desktop';
import { AiSection, McpSection, SkillsSection, DataSection, AppSection, PageCodeSetting } from './AppSettings';
import SearchSettings, { searchValuesFrom, searchPayload } from './SearchSettings';
import EmailSettings from './EmailSettings';
import SearchWizard from './SearchWizard';
import { hasSearchBasics } from '../shared/search-criteria';
import { COVER_LETTER_FIELD, SEARCH_FIELDS } from '../shared/search-fields';
import { isValidEmail, resolveSettingsSection, settingsSectionsFor, type SettingsSectionId } from './chrome';
import Icon from './Icon';
import ConfirmButton, { InlineConfirm } from './InlineConfirm';

// Settings store plain paths, not file:// URLs; strip the scheme if one was
// pasted (Node handles forward or back slashes either way).
const cleanPath = (s) => {
  const p = s.trim().replace(/^file:\/\/\//, '');
  try { return decodeURI(p); } catch { return p; }
};

// The editable values as the server has them, used as the "clean" baseline
// the form is compared against to know whether there are unsaved changes.
const valuesFrom = (s) => ({
  name: s.person_name ?? '',
  preferredName: s.preferred_name || '',
  email: s.email || '',
  search: searchValuesFrom(s),
  resumePath: s.resume_path ?? '',
  documentsDir: s.documents_dir ?? '',
  answersPath: s.answers_path ?? '',
  coverLetter: s.cover_letter_instructions || '',
  applyMaxOpen: s.apply_max_open ?? 3
});

// Nobody has filled in this person's job search yet.
const searchIsBlank = (v) => SEARCH_FIELDS.every(f => !v[f.key].trim()) && !hasSearchBasics({ search_criteria: v.search_criteria });

// Which form values each person section edits (for its unsaved dot).
const SECTION_FIELDS = {
  profile: ['name', 'preferredName', 'email'],
  'job-search': ['search'],
  resume: ['resumePath', 'documentsDir'],
  applying: ['answersPath', 'coverLetter', 'applyMaxOpen'],
};

const PERSON_INTRO = 'These settings apply only to the selected person; every person has their own.';

// The Settings page (⚙ in the title bar): a full-window page with Back and the section list on
// the left and one section on the right. The person sections (Profile, Job search, Resume &
// documents, Applying) share one form and one Save, whose values live here so they survive switching
// sections; the app sections (AI, MCP connections, Skills, Data, App) save themselves.
//
// App mounts this with key={personId}, so switching person remounts it with
// a fresh form. Edits are kept until Save settings; dirty state is reported
// through onDirtyChange; App sets onLeave while the page has to ask before leaving.
export default function SettingsPage({ personId, personName, section: requested, onSection, onBack, onDirtyChange, onSaved, aiReady, onOpenSearches, onReviewAnswers, canReviewAnswers, onRunSetup, onLeave, onStay, jobCount = 0, onlyPerson, onRemovePerson }: any) {
  const [settings, setSettings] = useState<any>(null);
  const [baseline, setBaseline] = useState<any>(null);
  const [name, setName] = useState(personName || '');
  const [preferredName, setPreferredName] = useState('');
  const [email, setEmail] = useState('');
  const [search, setSearch] = useState<any>(null);
  const [resumePath, setResumePath] = useState('');
  const [documentsDir, setDocumentsDir] = useState('');
  const [answersPath, setAnswersPath] = useState('');
  const [coverLetter, setCoverLetter] = useState('');
  const [applyMaxOpen, setApplyMaxOpen] = useState<any>(3);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<any>(null);
  // The job search wizard: null shows it only while the saved search is blank.
  const [wizard, setWizard] = useState<boolean | null>(null);
  // Set when Save stopped on a bad email: focus the field once Profile has mounted.
  const focusEmail = useRef(false);

  const hasPerson = personId != null;
  const section: SettingsSectionId = resolveSettingsSection(requested, hasPerson);
  const sections = settingsSectionsFor(hasPerson);

  const fill = (values) => {
    setName(values.name);
    setPreferredName(values.preferredName);
    setEmail(values.email);
    setSearch(values.search);
    setResumePath(values.resumePath);
    setDocumentsDir(values.documentsDir);
    setAnswersPath(values.answersPath);
    setCoverLetter(values.coverLetter);
    setApplyMaxOpen(values.applyMaxOpen);
  };

  useEffect(() => {
    if (personId == null) return undefined;
    let cancelled = false;
    fetchSettings(personId)
      .then(s => {
        if (cancelled) return;
        const values = valuesFrom(s);
        setSettings(s);
        setBaseline(values);
        fill(values);
      })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [personId]);

  const current = { name, preferredName, email, search, resumePath, documentsDir, answersPath, coverLetter, applyMaxOpen };
  const differs = (keys) => Boolean(baseline) && keys.some(k => JSON.stringify(current[k]) !== JSON.stringify(baseline[k]));
  const dirty = differs(Object.keys(current));
  const sectionDirty = (id) => Boolean(SECTION_FIELDS[id]) && differs(SECTION_FIELDS[id]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Closing or reloading the window with unsaved edits asks first: main holds it back and App sets onLeave.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    if (focusEmail.current && section === 'profile' && settings) {
      focusEmail.current = false;
      document.getElementById('settings-email')?.focus();
    }
  });

  // The OS file dialog; the chosen path becomes an unsaved edit like a typed one.
  const handleChooseFile = async () => {
    setError(null);
    const picked = await desktop?.call('pickFile', {
      title: 'Choose your standard resume',
      filters: [{ name: 'Resume', extensions: ['docx', 'pdf', 'md', 'txt'] }]
    });
    if (picked) setResumePath(picked);
  };

  const handleChooseAnswers = async () => {
    setError(null);
    const picked = await desktop?.call('pickFile', {
      title: 'Choose your standard application answers file',
      filters: [{ name: 'Markdown or text', extensions: ['md', 'txt'] }]
    });
    if (picked) setAnswersPath(picked);
  };

  const handleDrop = (file) => {
    const p = file && desktop?.pathForFile(file);
    if (p) setResumePath(p);
  };

  // Saving keeps the page open: the saved values are re-read so warnings that
  // depend on the saved state update at once, and they become the new baseline.
  // The form is noValidate (the Email field may not be mounted), so the email
  // is checked here first.
  // Returns whether everything is saved.
  const save = async () => {
    if (saving) return false;
    if (!dirty) return true;
    if (!isValidEmail(email)) {
      setError('Enter a valid email address, or leave it blank.');
      if (section === 'profile') document.getElementById('settings-email')?.focus();
      else {
        focusEmail.current = true;
        onSection?.('profile');
      }
      return false;
    }
    setSaving(true);
    setError(null);
    try {
      const path = cleanPath(resumePath);
      const saved = await saveSettings(personId, { name, preferred_name: preferredName.trim(), email: email.trim(), ...searchPayload(search), resume_path: path, documents_dir: cleanPath(documentsDir), answers_path: cleanPath(answersPath), [COVER_LETTER_FIELD.key]: coverLetter, apply_max_open: Number(applyMaxOpen) || 3 });
      if (saved?.task_error) setError(`Settings saved, but the scheduled task couldn't be updated: ${saved.task_error}`);
      onSaved?.();
      const s = await fetchSettings(personId);
      const values = valuesFrom(s);
      setSettings(s);
      setBaseline(values);
      fill(values);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleSave = (e) => { e.preventDefault(); save(); };

  // The wizard's resume: one it can't read is refused, and only the path is saved before the AI reads it.
  const chooseWizardResume = async () => {
    setError(null);
    try {
      const picked = await desktop?.call('pickFile', {
        title: 'Choose your resume',
        filters: [{ name: 'Resume', extensions: ['docx', 'pdf', 'md', 'markdown', 'txt', 'html', 'htm'] }]
      });
      if (!picked) return;
      const { problem } = await checkResume(picked);
      if (problem) setError(problem);
      else setResumePath(picked);
    } catch (err) {
      setError(err.message);
    }
  };
  const saveWizardResume = async () => {
    const resume_path = cleanPath(resumePath);
    setError(null);
    if (resume_path === baseline.resumePath) return true;
    setSaving(true);
    try {
      setSettings(await saveSettings(personId, { resume_path }));
      setResumePath(resume_path);
      setBaseline(b => ({ ...b, resumePath: resume_path }));
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Discarding undoes the recommendations used, so the analysis offers them again.
  const [discards, setDiscards] = useState(0);
  const handleDiscard = () => {
    setDiscards(n => n + 1);
    if (baseline) fill(baseline);
    setError(null);
  };

  const dropProps = {
    onDragOver: (e) => e.preventDefault(),
    onDrop: (e) => {
      e.preventDefault();
      handleDrop(e.dataTransfer.files?.[0]);
    }
  };

  const shownName = settings?.person_name ?? personName;
  const intro = <p className="settings-intro">{PERSON_INTRO}</p>;

  const profile = (
    <section className="settings-section" aria-labelledby="settings-profile">
      <h2 id="settings-profile">Profile</h2>
      {intro}
      <div className="settings-row">
        <label htmlFor="settings-name">Person name</label>
        <div className="settings-field">
          <input
            id="settings-name"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="Who these jobs and this resume belong to"
          />
        </div>
      </div>
      <div className="settings-row">
        <label htmlFor="settings-preferred-name">Preferred name</label>
        <div className="settings-field">
          <input
            id="settings-preferred-name"
            value={preferredName}
            onChange={e => setPreferredName(e.target.value)}
            placeholder="How this person signs their cover letters, e.g. Ian Lee"
          />
          <span className="settings-hint">
            Generated cover letters are signed with this name. Leave blank to sign with the name on the resume.
          </span>
        </div>
      </div>
      <div className="settings-row">
        <label htmlFor="settings-email">Email address</label>
        <div className="settings-field">
          <input
            id="settings-email"
            type="email"
            value={email}
            onChange={e => setEmail(e.target.value)}
            placeholder="Where this person's job digest emails are addressed"
          />
          <span className="settings-hint">
            Used as the recipient when generating the "Interested jobs" digest email for this person.
          </span>
        </div>
      </div>
    </section>
  );

  const [removing, setRemoving] = useState(false);
  const handleRemove = async () => {
    setRemoving(true);
    setError(null);
    try {
      await onRemovePerson();
    } catch (err) {
      setError(err.message);
      setRemoving(false);
    }
  };
  const removal = (
    <section className="settings-section settings-remove" aria-labelledby="settings-remove">
      <h2 id="settings-remove">Remove {shownName}</h2>
      <p className="settings-intro">
        Removes {shownName} from JobTracker, with their jobs, interviews, emails, searches and settings.
        Companies and contacts are shared, so they stay. So do files on this computer, such as resumes and cover letters.
      </p>
      <div className="settings-actions-inline">
        <ConfirmButton className="clear-btn settings-remove-btn" disabled={onlyPerson || removing || saving}
          ask={`Remove ${shownName}${jobCount ? ` and their ${jobCount} job${jobCount === 1 ? '' : 's'}` : ''}? JobTracker backs up its data first.`}
          yes="Remove" onConfirm={handleRemove}>
          {removing ? 'Removing…' : `Remove ${shownName}…`}
        </ConfirmButton>
      </div>
      {onlyPerson && <span className="settings-hint">{shownName} is the only person here. Add another person before you remove them.</span>}
    </section>
  );

  const resume = settings && (
    <section className="settings-section" aria-labelledby="settings-resume">
      <h2 id="settings-resume">Resume &amp; documents</h2>
      {intro}
      <div className="settings-row">
        <label htmlFor="settings-resume-path">Standard resume (PDF, Word, Markdown, or plain text)</label>
        <div className="settings-field">
          <div className="url-row" {...dropProps}>
            <input
              id="settings-resume-path"
              value={resumePath}
              onChange={e => setResumePath(e.target.value)}
              placeholder="Choose your resume file, or drop it here"
            />
            <button type="button" className="clear-btn browse-btn" onClick={handleChooseFile} title="Pick the resume with the file dialog">
              Choose file…
            </button>
          </div>
          <span className="settings-hint">
            The source of truth for generated documents — tailored resumes and cover letters never claim anything that isn't in it.
            Generated documents keep your resume's sections, order, look and file type: a PDF resume gives PDFs, a Word resume gives Word files. Only a resume whose text can't be read, such as a scan, gets JobTracker's standard layout.
            {settings.resume_path && !settings.resume_exists && (
              <span className="settings-warn"> ⚠ The saved path doesn't exist.</span>
            )}
            {settings.resume_is_snapshot && resumePath === settings.resume_path && (
              <span className="settings-warn"> ⚠ This is a frozen copy stored by an old-style drop — choose or drop the file again so it can stay in sync with your original.</span>
            )}
          </span>
        </div>
      </div>
      <div className="settings-row">
        <label htmlFor="settings-documents-dir">Documents folder</label>
        <div className="settings-field">
          <input
            id="settings-documents-dir"
            value={documentsDir}
            onChange={e => setDocumentsDir(e.target.value)}
            placeholder={settings.documents_dir_effective}
          />
          <span className="settings-hint">
            Each job gets its own subfolder here for its generated files. Leave blank for the default: {settings.documents_dir_effective}
          </span>
        </div>
      </div>
    </section>
  );

  const applying = settings && (
    <section className="settings-section" aria-labelledby="settings-applying">
      <h2 id="settings-applying">Applying</h2>
      {intro}
      <div className="settings-row">
        <label htmlFor="settings-answers-path">Standard application answers (Markdown)</label>
        <div className="settings-field">
          <div className="url-row" onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              const file = e.dataTransfer.files?.[0];
              const p = file && desktop?.pathForFile(file);
              if (p) setAnswersPath(p);
            }}>
            <input
              id="settings-answers-path"
              value={answersPath}
              onChange={e => setAnswersPath(e.target.value)}
              placeholder={settings.answers_path_default}
            />
            <button type="button" className="clear-btn browse-btn" onClick={handleChooseAnswers} title="Pick the answers file with the file dialog">
              Choose file…
            </button>
          </div>
          <span className="settings-hint">
            The answers you give on job application forms. Claude fills in your applications from them.
            Leave blank to use {settings.answers_path_default}.
            {answersPath === settings.answers_path && (settings.answers_exists
              ? <> <button type="button" className="link-btn" onClick={() => desktop?.call('openPath', { path: settings.answers_path_effective })}>Open it</button></>
              : " It doesn't exist yet, so it will be created from a blank template the first time you open a job's Apply tab.")}
          </span>
          {onReviewAnswers && settings.answers_exists && answersPath === settings.answers_path && (
            <>
              <div className="settings-actions-inline">
                <button type="button" className="clear-btn" disabled={!canReviewAnswers} onClick={onReviewAnswers}>Review with Claude</button>
              </div>
              <span className="settings-hint">
                {canReviewAnswers
                  ? 'Claude looks for questions to merge, answers to reword so they fit any employer, and ones your resume already covers. It works in the assistant panel and asks you before it changes anything.'
                  : 'The assistant is working. You can start a review when it is done.'}
              </span>
            </>
          )}
        </div>
      </div>
      <div className="settings-row">
        <label htmlFor="settings-cover-letter">{COVER_LETTER_FIELD.label}</label>
        <div className="settings-field">
          <textarea id="settings-cover-letter" rows={5} value={coverLetter} onChange={e => setCoverLetter(e.target.value)}
            placeholder={'For example:\n- Keep it to three short paragraphs\n- Mention that I volunteer as a mentor\n- Friendly, not formal'} />
          <span className="settings-hint">
            {COVER_LETTER_FIELD.hint} You can still add instructions for a single job when you generate its documents.
          </span>
        </div>
      </div>
      <div className="settings-row">
        <label htmlFor="settings-apply-max-open">Automated applications open at once</label>
        <div className="settings-field">
          <input id="settings-apply-max-open" style={{ width: 90 }} type="number" min={1} max={10} value={applyMaxOpen} onChange={e => setApplyMaxOpen(e.target.value)} />
          <span className="settings-hint">
            When Claude works through your application queue, how many it can fill in and leave open for you to submit before it stops starting more.
            Applications you fill in yourself are never limited.
          </span>
        </div>
      </div>
      <PageCodeSetting />
    </section>
  );

  const showWizard = section === 'job-search' && Boolean(settings && search) && (wizard ?? searchIsBlank(baseline.search));
  const personSection = SECTION_FIELDS[section] !== undefined;

  let body;
  if (personSection) {
    body = (
      <>
        {error && <div className="error-banner">{error}</div>}
        {!settings && !error && <div className="picker-empty">Loading…</div>}
        {settings && (
          <form className="settings-form-page" onSubmit={handleSave} noValidate>
            {section === 'profile' && profile}
            {section === 'job-search' && search && (
              <SearchSettings
                personId={personId}
                value={search}
                onChange={setSearch}
                blocker={settings.search_blocker}
                dirty={dirty}
                aiReady={aiReady}
                onOpenSearches={onOpenSearches}
                onOpenSection={onSection}
                onWalkThrough={() => { setError(null); setWizard(true); }}
                hasResume={settings.resume_exists}
                intro={intro}
                discards={discards}
              />
            )}
            {section === 'resume' && resume}
            {section === 'applying' && applying}
            <div className="settings-actions">
              <button type="submit" className="primary-btn" disabled={saving || !dirty}>
                {saving ? 'Saving…' : 'Save settings'}
              </button>
              <button type="button" className="clear-btn" onClick={handleDiscard} disabled={saving || !dirty}>
                Discard changes
              </button>
              {dirty && <span className="settings-dirty">Unsaved changes</span>}
            </div>
          </form>
        )}
        {settings && section === 'profile' && removal}
      </>
    );
  } else {
    body = section === 'email' ? <EmailSettings personId={personId} personName={shownName} aiReady={aiReady} onOpenSection={onSection} />
      : section === 'mcp' ? <McpSection />
      : section === 'skills' ? <SkillsSection />
      : section === 'data' ? <DataSection />
      : section === 'app' ? <AppSection onRunSetup={onRunSetup} />
      : <AiSection />;
  }

  const groups = (['person', 'app'] as const)
    .map(g => ({ g, items: sections.filter(s => s.group === g) }))
    .filter(x => x.items.length);

  const leaveAsk = onLeave && <InlineConfirm className="settings-leave" ask="You have unsaved changes in Settings. Leave without saving?"
    yes="Leave" no="Stay" onYes={onLeave} onNo={onStay} />;

  return (
    <div className="settings-shell">
      <nav className="settings-nav" aria-label="Settings sections">
        <button type="button" className="settings-back" aria-label="Back" onClick={onBack}>
          <Icon name="back" size={18} />Back
        </button>
        <div className="settings-nav-head">
          <h1>Settings</h1>
          {hasPerson && shownName && <div className="settings-subtitle">for {shownName}</div>}
        </div>
        {!hasPerson && <p className="settings-empty">Add a person first — person settings belong to a person.</p>}
        <div className="settings-nav-sections">
          {groups.map(({ g, items }) => (
            <div className="settings-nav-group" key={g}>
              <h2>{g === 'person' ? 'Person' : 'App'}</h2>
              {items.map(s => {
                const unsaved = sectionDirty(s.id);
                return (
                  <button type="button" key={s.id} aria-current={s.id === section ? 'page' : undefined}
                    aria-label={unsaved ? `${s.label}, unsaved changes` : undefined}
                    onClick={() => onSection?.(s.id)}>
                    {s.label}{unsaved && <span className="settings-nav-dot" aria-hidden="true">•</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </nav>
      {showWizard ? (
        <main className="settings-main setup setup-embed">
          {leaveAsk}
          <SearchWizard
            personId={personId}
            value={search}
            onChange={setSearch}
            start={0}
            aiReady={aiReady}
            resumePath={resumePath}
            onChooseResume={chooseWizardResume}
            onUseResume={saveWizardResume}
            onOpenAi={() => onSection?.('ai')}
            onFinish={async () => { if (await save()) setWizard(false); }}
            finishLabel="Save my job search"
            onClose={() => { setError(null); setWizard(false); }}
            closeLabel="See all settings"
            busy={saving}
            error={error}
            schedule
          />
        </main>
      ) : (
        <main className="secondary settings-main">
          <div className="settings-page">{leaveAsk}{body}</div>
        </main>
      )}
    </div>
  );
}
