import { useEffect, useState } from 'react';
import { fetchSettings, saveSettings } from './api';
import { desktop } from './desktop';
import AppSettings from './AppSettings';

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
  searchInstructions: s.search_instructions || '',
  resumePath: s.resume_path ?? '',
  documentsDir: s.documents_dir ?? ''
});

// The Settings page (rail → Settings) for the selected person: profile, job
// search guidance, the standard resume (the source of truth for tailored
// documents) and where per-job document folders are created. The desktop app
// reads the resume file where it is: choosing or dropping it records its real path.
//
// App mounts this with key={personId}, so switching person remounts it with
// a fresh form. Edits are kept until Save settings; dirty state is reported
// through onDirtyChange so App can ask before navigating away.
export default function SettingsPage({ personId, personName, onBack, onDirtyChange, onSaved }: any) {
  const [settings, setSettings] = useState<any>(null);
  const [baseline, setBaseline] = useState<any>(null);
  const [name, setName] = useState(personName || '');
  const [preferredName, setPreferredName] = useState('');
  const [email, setEmail] = useState('');
  const [searchInstructions, setSearchInstructions] = useState('');
  const [resumePath, setResumePath] = useState('');
  const [documentsDir, setDocumentsDir] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<any>(null);

  const fill = (values) => {
    setName(values.name);
    setPreferredName(values.preferredName);
    setEmail(values.email);
    setSearchInstructions(values.searchInstructions);
    setResumePath(values.resumePath);
    setDocumentsDir(values.documentsDir);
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

  const current = { name, preferredName, email, searchInstructions, resumePath, documentsDir };
  const dirty = Boolean(baseline) && Object.keys(current).some(k => current[k] !== baseline[k]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Closing or reloading the tab with unsaved edits gets the browser's own prompt.
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // The OS file dialog; the chosen path becomes an unsaved edit like a typed one.
  const handleChooseFile = async () => {
    setError(null);
    const picked = await desktop?.call('pickFile', {
      title: 'Choose your standard resume',
      filters: [{ name: 'Resume', extensions: ['docx', 'pdf', 'md', 'txt'] }]
    });
    if (picked) setResumePath(picked);
  };

  const handleDrop = (file) => {
    const p = file && desktop?.pathForFile(file);
    if (p) setResumePath(p);
  };

  // Saving keeps the page open: the saved values are re-read so warnings that
  // depend on the saved state update at once, and they become the new baseline.
  const handleSave = async (e) => {
    e.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    setError(null);
    try {
      const path = cleanPath(resumePath);
      await saveSettings(personId, { name, preferred_name: preferredName.trim(), email: email.trim(), search_instructions: searchInstructions, resume_path: path, documents_dir: cleanPath(documentsDir) });
      onSaved?.();
      const s = await fetchSettings(personId);
      const values = valuesFrom(s);
      setSettings(s);
      setBaseline(values);
      fill(values);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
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

  const head = (
    <>
      <button type="button" className="clear-btn back-btn" onClick={onBack}>← Back to jobs</button>
      <header className="settings-head">
        <h1>Settings</h1>
        {personId != null && shownName && <div className="settings-subtitle">for {shownName}</div>}
        {personId != null && (
          <p className="settings-intro">These settings apply only to the selected person; every person has their own.</p>
        )}
      </header>
    </>
  );

  if (personId == null) {
    return (
      <div className="settings-page">
        {head}
        <p className="settings-empty">Add a person first — settings belong to a person.</p>
        <AppSettings />
      </div>
    );
  }

  return (
    <div className="settings-page">
      {head}
      {error && <div className="error-banner">{error}</div>}
      {!settings && !error && <div className="picker-empty">Loading…</div>}
      {settings && (
        <form className="settings-form-page" onSubmit={handleSave}>
          <section className="settings-section" aria-labelledby="settings-profile">
            <h2 id="settings-profile">Profile</h2>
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

          <section className="settings-section" aria-labelledby="settings-job-search">
            <h2 id="settings-job-search">Job search</h2>
            <div className="settings-row stacked">
              <label htmlFor="settings-search-instructions">Job search instructions</label>
              <div className="settings-field">
                <textarea
                  id="settings-search-instructions"
                  rows={6}
                  value={searchInstructions}
                  onChange={e => setSearchInstructions(e.target.value)}
                  placeholder="e.g. Staff-level backend roles, remote or Austin, $180k+ base; skip agencies and anything requiring relocation."
                />
                <span className="settings-hint">
                  Standing guidance for the AI that searches for this person's jobs — target roles, locations, salary floor, preferred sources, deal-breakers.
                </span>
              </div>
            </div>
          </section>

          <section className="settings-section" aria-labelledby="settings-resume">
            <h2 id="settings-resume">Resume &amp; documents</h2>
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
                  <button type="button" className="clear-btn browse-btn" onClick={handleChooseFile} title="Pick the resume with the Windows file dialog">
                    Choose file…
                  </button>
                </div>
                <span className="settings-hint">
                  The source of truth for generated documents — tailored resumes and cover letters never claim anything that isn't in it.
                  With a Word (.docx) resume, generated documents are .docx files that mirror its formatting; other formats produce Markdown.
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

          <section className="settings-section" aria-labelledby="settings-ai">
            <h2 id="settings-ai">AI</h2>
            <div className="settings-row">
              <div className="settings-label">Anthropic API credentials</div>
              <div className="settings-field settings-value">
                {settings.api_credentials_found
                  ? '✓ found in the server environment.'
                  : <span className="settings-warn">⚠ not found — set ANTHROPIC_API_KEY in the server's environment and restart it before generating documents.</span>}
              </div>
            </div>
          </section>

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
      <AppSettings />
    </div>
  );
}
