import React, { useEffect, useState } from 'react';
import { fetchSettings, saveSettings, uploadResumeFile } from './api.js';
import { supportsFilePicker, saveResumeLink, getResumeLink, clearResumeLink, syncResumeFromLink } from './resumeLink.js';

// Settings store plain paths, not file:// URLs; strip the scheme if one was
// pasted (Node handles forward or back slashes either way).
const cleanPath = (s) => {
  const p = s.trim().replace(/^file:\/\/\//, '');
  try { return decodeURI(p); } catch { return p; }
};

const SYNC_MESSAGES = {
  synced: '✓ Snapshot refreshed from the original.',
  unchanged: '✓ Already up to date.',
  'no-link': 'No linked original — choose or drop the file again to link it.',
  'not-in-use': 'The configured resume is not the linked snapshot, so nothing was refreshed.',
  permission: 'The browser needs permission to re-read the original — click Refresh again and allow access.',
  unreadable: 'The original file could not be read (moved or deleted?).'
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
// documents) and where per-job document folders are created. The Anthropic
// API key is deliberately not managed here — the server reads it from its
// environment.
//
// Choosing/dropping the resume uploads a snapshot the server can read, and —
// in browsers with the File System Access API — also stores a handle to the
// ORIGINAL file so the snapshot can be refreshed automatically before each
// generation instead of the user re-providing the file after every edit.
//
// App mounts this with key={personId}, so switching person remounts it with
// a fresh form. Edits are kept until Save settings; dirty state is reported
// through onDirtyChange so App can ask before navigating away.
export default function SettingsPage({ personId, personName, authEnabled, onManageUsers, onBack, onDirtyChange, onSaved }) {
  const [settings, setSettings] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [name, setName] = useState(personName || '');
  const [preferredName, setPreferredName] = useState('');
  const [email, setEmail] = useState('');
  const [searchInstructions, setSearchInstructions] = useState('');
  const [resumePath, setResumePath] = useState('');
  const [documentsDir, setDocumentsDir] = useState('');
  const [link, setLink] = useState(null);
  const [syncMsg, setSyncMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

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
    getResumeLink(personId).then(l => { if (!cancelled) setLink(l || null); });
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

  // The server stores an upload as the resume path straight away, so it is
  // part of the saved state rather than an unsaved edit.
  const applyUpload = async (result, handle) => {
    setSettings(result);
    setResumePath(result.path);
    setBaseline(b => (b ? { ...b, resumePath: result.path } : b));
    if (handle) {
      await saveResumeLink(personId, handle, result.path);
      setLink(await getResumeLink(personId));
    } else {
      await clearResumeLink(personId);
      setLink(null);
    }
  };

  // Native OS file dialog; keeps a handle to the original when possible.
  const handleChooseFile = async () => {
    setError(null);
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{
          description: 'Resume',
          accept: {
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
            'application/pdf': ['.pdf'],
            'text/markdown': ['.md'],
            'text/plain': ['.txt']
          }
        }]
      });
      setBusy(true);
      await applyUpload(await uploadResumeFile(personId, await handle.getFile()), handle);
    } catch (err) {
      if (err?.name !== 'AbortError') setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = async (item, file) => {
    setError(null);
    setBusy(true);
    try {
      // Must be requested synchronously inside the drop event; may be
      // unsupported (then we still get the file's content, just no link).
      let handle = null;
      try {
        if (item?.getAsFileSystemHandle) handle = await item.getAsFileSystemHandle();
      } catch { /* no handle — content-only drop */ }
      if (handle && handle.kind !== 'file') return;
      const f = handle ? await handle.getFile() : file;
      if (!f) return;
      await applyUpload(await uploadResumeFile(personId, f), handle);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setError(null);
    setSyncMsg(null);
    setBusy(true);
    try {
      const result = await syncResumeFromLink({ personId, interactive: true });
      setSyncMsg(SYNC_MESSAGES[result] || result);
      setSettings(await fetchSettings(personId));
      setLink(await getResumeLink(personId));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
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
      // A manually entered path replaces the managed snapshot — the stored
      // handle no longer describes what generation reads, so drop it.
      if (link && path !== link.managedPath) {
        await clearResumeLink(personId);
        setLink(null);
      }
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
    setSyncMsg(null);
  };

  const dropProps = {
    onDragOver: (e) => e.preventDefault(),
    onDrop: (e) => {
      e.preventDefault();
      handleDrop(e.dataTransfer.items?.[0], e.dataTransfer.files?.[0]);
    }
  };

  const linkInUse = link && settings && settings.resume_path === link.managedPath;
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
                  {supportsFilePicker() && (
                    <button type="button" className="clear-btn browse-btn" onClick={handleChooseFile} disabled={busy} title="Pick the resume with the Windows file dialog">
                      {busy ? 'Working…' : 'Choose file…'}
                    </button>
                  )}
                </div>
                <span className="settings-hint">
                  The source of truth for generated documents — tailored resumes and cover letters never claim anything that isn't in it.
                  With a Word (.docx) resume, generated documents are .docx files that mirror its formatting; other formats produce Markdown.
                  {settings.resume_path && !settings.resume_exists && (
                    <span className="settings-warn"> ⚠ The saved path doesn't exist on the server machine.</span>
                  )}
                  {linkInUse && (
                    <span className="settings-ok"> ✓ Linked to your original “{link.name}” — the snapshot refreshes from it automatically before each generation.</span>
                  )}
                  {settings.resume_is_managed && !linkInUse && resumePath === settings.resume_path && (
                    <span className="settings-warn"> ⚠ This snapshot has no link to your original in this browser — edits to the original won't be picked up until you choose or drop the file again.</span>
                  )}
                  {settings.resume_is_snapshot && resumePath === settings.resume_path && (
                    <span className="settings-warn"> ⚠ This is a frozen copy stored by an old-style drop — choose or drop the file again so it can stay in sync with your original.</span>
                  )}
                  {syncMsg && <span className="settings-ok"> {syncMsg}</span>}
                </span>
                {linkInUse && (
                  <button type="button" className="clear-btn refresh-btn" onClick={handleRefresh} disabled={busy}>
                    {busy ? 'Refreshing…' : '⟳ Refresh from original now'}
                  </button>
                )}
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

          {/* #78 adds its "Appearance" section here, between AI and Users. */}

          {authEnabled && (
            <section className="settings-section" aria-labelledby="settings-users">
              <h2 id="settings-users">Users</h2>
              <div className="settings-users-row">
                <span>Sign-in accounts and which person each one sees.</span>
                <button type="button" className="clear-btn" onClick={onManageUsers}>Manage users…</button>
              </div>
            </section>
          )}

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
    </div>
  );
}
