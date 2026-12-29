import { useEffect, useState } from 'react';
import { fetchMcpStatus, fetchDesktopPreview, connectMcp, fetchProviders, saveProviders, saveProviderKey, fetchProviderModels, fetchAppSettings, saveAppSettings, fetchDataInfo, openDataFolder, backupData, importData, fillLogos, fetchSkills, customizeSkill, resetSkill, fetchUpdateState, checkForUpdates } from './api';
import { desktop } from './desktop';
import { updateButton } from './chrome';
import ConfirmButton, { InlineConfirm } from './InlineConfirm';

// Settings that apply to the whole app rather than the selected person. Each section is a page
// of its own in Settings (SettingsPage.tsx), keeps the Settings look (settings-section /
// settings-row), and saves itself.

export function McpSection() {
  const [status, setStatus] = useState<any>(null);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<any>(null);
  const [error, setError] = useState<any>(null);

  const load = () => fetchMcpStatus().then(setStatus).catch(err => setError(err.message));
  useEffect(() => { load(); }, []);

  const connect = async (client) => {
    setBusy(client);
    setError(null);
    setMsg(null);
    try {
      const r = await connectMcp(client);
      setMsg(r.note || 'Connected.');
      setPreview(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const copy = (text) => navigator.clipboard.writeText(text).then(() => setMsg('Copied.'));

  return (
    <section className="settings-section" aria-labelledby="settings-mcp">
      <h2 id="settings-mcp">MCP connections</h2>
      <p className="settings-hint">
        Claude and other AI apps reach your jobs through JobTracker's MCP server, which works even when this window is closed.
      </p>
      {error && <div className="error-banner">{error}</div>}
      {status?.devBuild && <div className="settings-warn">⚠ This is a development build: connecting points Claude at this checkout, not the installed app.</div>}
      {!status && !error && <div className="picker-empty">Checking…</div>}
      {status && (
        <>
          <div className="settings-row">
            <div className="settings-label">Claude Desktop</div>
            <div className="settings-field">
              <span className="settings-value">
                {status.desktop.error
                  ? <span className="settings-warn">⚠ {status.desktop.error}</span>
                  : status.desktop.current
                    ? <span className="settings-ok">✓ Connected to this app.</span>
                    : status.desktop.entry
                      ? <span className="settings-warn">⚠ Points at another JobTracker server.</span>
                      : 'Not connected.'}
              </span>
              {!status.desktop.current && !status.desktop.error && !preview && (
                <button type="button" className="clear-btn" onClick={() => fetchDesktopPreview().then(setPreview).catch(err => setError(err.message))}>
                  Connect Claude Desktop…
                </button>
              )}
              {preview && (
                <div className="mcp-preview">
                  <span className="settings-hint">This sets <code>mcpServers.jobtracker</code> in {preview.file} (other entries are kept; a .bak copy is saved):</span>
                  <pre className="code-block">{JSON.stringify({ jobtracker: preview.after }, null, 2)}</pre>
                  {preview.before && <span className="settings-hint">It replaces: <code>{JSON.stringify(preview.before)}</code></span>}
                  <div className="settings-actions-inline">
                    <button type="button" className="primary-btn" disabled={!!busy} onClick={() => connect('claude-desktop')}>{busy === 'claude-desktop' ? 'Connecting…' : 'Write it'}</button>
                    <button type="button" className="clear-btn" onClick={() => setPreview(null)}>Cancel</button>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-label">Claude Code</div>
            <div className="settings-field">
              <span className="settings-value">
                {!status.code.available
                  ? <span className="settings-warn">⚠ Claude Code isn't installed. Run this once it is:</span>
                  : status.code.current
                    ? <span className="settings-ok">✓ Connected to this app.</span>
                    : status.code.configured ? <span className="settings-warn">⚠ Points at another JobTracker server.</span> : 'Not connected.'}
              </span>
              {status.code.available && !status.code.current && (
                <button type="button" className="clear-btn" disabled={!!busy} onClick={() => connect('claude-code')}>
                  {busy === 'claude-code' ? 'Connecting…' : 'Connect Claude Code'}
                </button>
              )}
              {!status.code.available && <pre className="code-block">{status.code.command}</pre>}
            </div>
          </div>
          <div className="settings-row">
            <div className="settings-label">Other clients</div>
            <div className="settings-field">
              <pre className="code-block">{status.json}</pre>
              <div className="settings-actions-inline">
                <button type="button" className="clear-btn" onClick={() => copy(status.json)}>Copy JSON</button>
                <button type="button" className="clear-btn" onClick={() => copy(`"${status.command}" ${status.args.map(a => `"${a}"`).join(' ')}`)}>Copy command</button>
              </div>
            </div>
          </div>
          {msg && <div className="settings-ok">{msg}</div>}
        </>
      )}
    </section>
  );
}

const KEY_HELP = {
  anthropic: { label: "Anthropic API key", url: "https://console.anthropic.com/settings/keys" },
  openai: { label: "OpenAI API key", url: "https://platform.openai.com/api-keys" },
};

function ProviderRow({ row, index, count, onMove, onToggle, onModel, onKey, dragHandlers }) {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState(row.model);
  const [keyText, setKeyText] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const isKey = row.id === "anthropic" || row.id === "openai";
  const st = row.status;
  useEffect(() => { setModel(row.model); }, [row.model]);
  useEffect(() => {
    if (row.enabled && st?.ready) fetchProviderModels(row.id).then(r => setModels(r.models || [])).catch(() => {});
  }, [row.id, row.enabled, st?.ready]);

  const saveKey = async (value) => {
    setSavingKey(true);
    try { await onKey(row.id, value); setKeyText(""); } finally { setSavingKey(false); }
  };

  return (
    <li className={`provider-row${row.enabled ? "" : " off"}`} draggable {...dragHandlers}>
      <div className="provider-head">
        <span className="provider-grip" title="Drag to reorder" aria-hidden="true">⋮⋮</span>
        <span className="provider-rank">{index + 1}</span>
        <span className="provider-title">{row.title}</span>
        <span className="provider-status">
          {!row.enabled ? <span className="settings-value">Off</span>
            : !st ? "Checking…"
            : st.ready ? <span className="settings-ok">✓ {st.detail}{st.keySource === "environment" ? " (from the environment)" : ""}</span>
            : <span className="settings-warn">⚠ {st.detail}</span>}
        </span>
        <span className="provider-move">
          <button type="button" className="icon-btn" aria-label={`Move ${row.title} up`} disabled={index === 0} onClick={() => onMove(index, index - 1)}>↑</button>
          <button type="button" className="icon-btn" aria-label={`Move ${row.title} down`} disabled={index === count - 1} onClick={() => onMove(index, index + 1)}>↓</button>
        </span>
        <label className="switch" title={row.enabled ? "On" : "Off"}>
          <input type="checkbox" checked={row.enabled} onChange={e => onToggle(row.id, e.target.checked)} aria-label={`Use ${row.title}`} />
          <span className="switch-track" />
        </label>
      </div>
      {row.enabled && (
        <div className="provider-body">
          <label className="provider-field">
            <span>Model</span>
            <input
              list={`models-${row.id}`}
              value={model}
              placeholder={row.defaultModel ? `Default: ${row.defaultModel}` : "The provider's default"}
              onChange={e => setModel(e.target.value)}
              onBlur={() => model !== row.model && onModel(row.id, model)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
            />
            <datalist id={`models-${row.id}`}>{models.map(m => <option key={m} value={m} />)}</datalist>
          </label>
          {isKey && (
            <div className="provider-field">
              <span>{KEY_HELP[row.id].label}</span>
              <div className="provider-key">
                <input
                  type="password"
                  value={keyText}
                  autoComplete="off"
                  placeholder={st?.keySource === "saved" ? "•••••••• saved — paste a new key to replace it" : "Paste a key"}
                  onChange={e => setKeyText(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter" && keyText.trim()) { e.preventDefault(); saveKey(keyText); } }}
                />
                <button type="button" className="clear-btn" disabled={!keyText.trim() || savingKey} onClick={() => saveKey(keyText)}>Save key</button>
                {st?.keySource === "saved" && <button type="button" className="clear-btn" disabled={savingKey} onClick={() => saveKey("")}>Remove</button>}
              </div>
              <span className="settings-hint">Stored encrypted on this computer. Get one at <a href={KEY_HELP[row.id].url} target="_blank" rel="noreferrer">{KEY_HELP[row.id].url.replace("https://", "")}</a>.</span>
            </div>
          )}
          {st?.installSteps && (
            <div className="provider-field">
              <span>Install</span>
              <ol className="provider-steps">{st.installSteps.map(x => <li key={x}>{x}</li>)}</ol>
              <a href={st.installUrl} target="_blank" rel="noreferrer">{st.installUrl}</a>
            </div>
          )}
          {row.lastError && <span className="settings-hint">Last error: {row.lastError}</span>}
        </div>
      )}
    </li>
  );
}

export function AiSection() {
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  useEffect(() => {
    const load = () => fetchProviders().then(setState).catch(err => setError(err.message));
    load();
    // Signed in to Claude, or found signed out, in the title bar.
    return desktop?.on('claude.signIn', load);
  }, []);

  const save = async (rows) => {
    setState(s => ({ ...s, providers: rows }));
    try {
      setState(await saveProviders(rows.map(r => ({ id: r.id, enabled: r.enabled, model: r.model }))));
      setError(null);
    } catch (err) { setError(err.message); }
  };
  const rows = state?.providers ?? [];
  const move = (from, to) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    const [r] = next.splice(from, 1);
    next.splice(to, 0, r);
    save(next);
  };
  const active = rows.find(r => r.id === state?.active);

  return (
    <section className="settings-section" aria-labelledby="settings-ai">
      <h2 id="settings-ai">AI</h2>
      <p className="settings-hint">
        Searches, documents, research and interview questions use the highest provider that is on and ready, and move down the list if it fails.
        Drag to reorder.
      </p>
      {error && <div className="error-banner">{error}</div>}
      {state && (
        <p className="settings-value">
          {active ? <span className="settings-ok">Using now: {active.title}.</span> : <span className="settings-warn">⚠ No provider is ready. Turn one on and sign in or add a key.</span>}
          {" "}<button type="button" className="link-btn" onClick={() => fetchProviders(true).then(setState).catch(err => setError(err.message))}>Check again</button>
        </p>
      )}
      <ol className="provider-list">
        {rows.map((row, i) => (
          <ProviderRow
            key={row.id}
            row={row}
            index={i}
            count={rows.length}
            onMove={move}
            onToggle={(id, on) => save(rows.map(r => r.id === id ? { ...r, enabled: on } : r))}
            onModel={(id, m) => save(rows.map(r => r.id === id ? { ...r, model: m.trim() } : r))}
            onKey={async (id, key) => { try { setState(await saveProviderKey(id, key)); setError(null); } catch (err) { setError(err.message); } }}
            dragHandlers={{
              onDragStart: e => { setDragFrom(i); e.dataTransfer.effectAllowed = "move"; },
              onDragOver: e => { if (dragFrom !== null) e.preventDefault(); },
              onDrop: e => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); setDragFrom(null); },
              onDragEnd: () => setDragFrom(null),
            }}
          />
        ))}
      </ol>
    </section>
  );
}

function size(bytes) {
  if (bytes > 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes > 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
}

export function DataSection() {
  const [info, setInfo] = useState<any>(null);
  const [msg, setMsg] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  const [logos, setLogos] = useState<any>(null);
  const [importFrom, setImportFrom] = useState(''); // chosen, waiting for a yes
  const [busy, setBusy] = useState('');
  const load = () => fetchDataInfo().then(setInfo).catch(err => setError(err.message));
  useEffect(() => { load(); }, []);
  const act = async (name, fn) => {
    setBusy(name); setError(null); setMsg(null);
    try { await fn(); } catch (err) { setError(err.message); } finally { setBusy(''); }
  };
  const runImport = (confirmed?: string) => act('import', async () => {
    setImportFrom('');
    const r = await importData(confirmed);
    if (r.confirm) setImportFrom(r.confirm);
    if (r.restarting) setMsg('Restarting to import…');
  });
  return (
    <section className="settings-section" aria-labelledby="settings-data">
      <h2 id="settings-data">Data</h2>
      {error && <div className="error-banner">{error}</div>}
      <div className="settings-row">
        <div className="settings-label">Location</div>
        <div className="settings-field">
          <span className="settings-value"><code>{info?.dataDir}</code>{info ? ` · ${size(info.bytes)}` : ''}</span>
          <div className="settings-actions-inline">
            <button type="button" className="clear-btn" onClick={() => act('open', openDataFolder)}>Open folder</button>
            <button type="button" className="clear-btn" disabled={!!busy} onClick={() => act('backup', async () => { const r = await backupData(); setMsg(`Backed up to ${r.file}`); load(); })}>{busy === 'backup' ? 'Backing up…' : 'Back up now'}</button>
          </div>
          {info?.backupCount > 0 && <span className="settings-hint">{info.backupCount} backup{info.backupCount === 1 ? '' : 's'} in data{'\\'}backups; the latest is {info.backups[0]}.</span>}
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-label">Import</div>
        <div className="settings-field">
          <div className="settings-actions-inline">
            <button type="button" className="clear-btn" disabled={!!busy} onClick={() => runImport()}>Import from another folder…</button>
          </div>
          {importFrom && <InlineConfirm ask={`Replace JobTracker's data with ${importFrom}? The current database is kept in data\\backups. JobTracker restarts to import.`}
            yes="Import and restart" no="Cancel" disabled={!!busy} onNo={() => setImportFrom('')} onYes={() => runImport(importFrom)} />}
          <span className="settings-hint">Replaces this data with another JobTracker data folder (such as the old web app's). The current database is kept as a backup.</span>
          {info?.lastImport && <span className="settings-hint">Last import: {info.lastImport.jobs} jobs from {info.lastImport.from} on {new Date(info.lastImport.at).toLocaleDateString()}.</span>}
        </div>
      </div>
      <div className="settings-row">
        <div className="settings-label">Company logos</div>
        <div className="settings-field">
          <div className="settings-actions-inline">
            <button type="button" className="clear-btn" disabled={!!busy} onClick={() => act('logos', async () => setLogos(await fillLogos(false)))}>Fill missing logos…</button>
          </div>
          {logos && !logos.updated && (
            logos.missing.length ? (
              <div className="mcp-preview">
                <span className="settings-hint">{logos.missing.length} of {logos.total} companies have a website but no logo. Their site icons would be used:</span>
                <pre className="code-block">{logos.missing.slice(0, 30).map(m => `${m.name}  →  ${m.logo_url}`).join('\n')}{logos.missing.length > 30 ? `\n… and ${logos.missing.length - 30} more` : ''}</pre>
                <div className="settings-actions-inline">
                  <button type="button" className="primary-btn" disabled={!!busy} onClick={() => act('logos', async () => setLogos(await fillLogos(true)))}>{busy === 'logos' ? 'Filling…' : 'Fill them'}</button>
                  <button type="button" className="clear-btn" onClick={() => setLogos(null)}>Cancel</button>
                </div>
              </div>
            ) : <span className="settings-ok">Every company with a website has a logo.</span>
          )}
          {logos?.updated !== undefined && <span className="settings-ok">Filled {logos.updated} logos.</span>}
        </div>
      </div>
      {msg && <div className="settings-ok">{msg}</div>}
    </section>
  );
}

const SKILL_LABELS = {
  'tailored-resume': 'Tailored resume',
  'tailored-cover-letter': 'Tailored cover letter',
  'research-company': 'Company research',
  'research-job': 'Job posting parsing',
  'summarize-job': 'Job summaries',
  'check-availability': 'Checking that a job is still open',
  'interview-questions': 'Interview questions',
  'jobtracker-job-search': 'Job search',
  'job-application-filler': 'Filling in applications',
  'application-answer-interview': 'Interviewing you for an answer',
  'standard-answers-review': 'Reviewing your standard answers',
};

export function SkillsSection() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  const load = () => fetchSkills().then(setData).catch(err => setError(err.message));
  useEffect(() => { load(); }, []);
  const act = async (fn) => { setError(null); try { const r = await fn(); if (r?.error) setError(r.error); } catch (err) { setError(err.message); } load(); };
  const label = (sk) => SKILL_LABELS[sk.name] || sk.name;
  const mine = data?.skills.filter(sk => sk.customized) ?? [];
  const reset = (list) => act(async () => { for (const sk of list) await resetSkill(sk.name); });
  return (
    <section className="settings-section" aria-labelledby="settings-skills">
      <h2 id="settings-skills">Skills</h2>
      <p className="settings-hint">The instructions the AI follows for each task. Customize one to edit your own copy (it opens in your editor); it is used from then on, for every person. Reset to default goes back to the version that comes with JobTracker.</p>
      {error && <div className="error-banner">{error}</div>}
      {data?.skills.map(sk => (
        <div className="settings-row" key={sk.name}>
          <div className="settings-label">{label(sk)}</div>
          <div className="settings-field">
            <div className="settings-actions-inline">
              <span className="settings-value">{sk.customized ? 'Your copy' : 'Default'}</span>
              <button type="button" className="clear-btn" onClick={() => act(() => customizeSkill(sk.name))}>{sk.customized ? 'Edit' : 'Customize…'}</button>
              <ConfirmButton className="clear-btn" disabled={!sk.customized} aria-label={`Reset ${label(sk)} to default`}
                title={sk.customized ? undefined : 'You haven\'t customized this skill'}
                ask={`Reset "${label(sk)}" to the default? Your copy is kept as SKILL.md.bak.`} yes="Reset" onConfirm={() => reset([sk])}>Reset to default</ConfirmButton>
            </div>
          </div>
        </div>
      ))}
      {data && (
        <div className="settings-actions-inline">
          <ConfirmButton className="clear-btn" disabled={!mine.length} title={mine.length ? undefined : 'You haven\'t customized any skill'}
            ask={`Reset ${mine.map(label).join(', ')} to the default? ${mine.length === 1 ? 'Your copy is' : 'Your copies are'} kept as SKILL.md.bak.`}
            yes="Reset" onConfirm={() => reset(mine)}>Reset all to defaults</ConfirmButton>
        </div>
      )}
      {data && <span className="settings-hint">Your copies are in <code>{data.dir}</code>.</span>}
    </section>
  );
}

function UpdateRow({ version, packaged }) {
  const [u, setU] = useState<any>(null);
  useEffect(() => {
    fetchUpdateState().then(setU).catch(() => {});
    return desktop?.on('update.state', s => setU(s));
  }, []);
  const text = !packaged ? 'Development builds don\'t update.'
    : u?.status === 'checking' ? 'Checking…'
    : u?.status === 'none' ? 'You have the latest version.'
    : u?.status === 'downloading' ? `Downloading ${u.version} (${u.percent}%)…`
    : u?.status === 'ready' ? (u.waitingFor ? `${u.version} is ready. ${updateButton(u).title}` : `${u.version} is ready: use Update in the title bar.`)
    : u?.status === 'error' ? `Couldn't check: ${u.message}`
    : '';
  return (
    <div className="settings-row">
      <div className="settings-label">Version</div>
      <div className="settings-field">
        <div className="settings-actions-inline">
          <span className="settings-value">{version}{packaged ? '' : ' (development build)'}</span>
          {packaged && <button type="button" className="clear-btn" disabled={u?.status === 'checking' || u?.status === 'downloading'} onClick={() => checkForUpdates().then(setU).catch(() => {})}>Check for updates</button>}
        </div>
        {text && <span className="settings-hint">{text}</span>}
      </div>
    </div>
  );
}

export function AppSection({ onRunSetup }: { onRunSetup?: () => void }) {
  const [s, setS] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  useEffect(() => { fetchAppSettings().then(setS).catch(err => setError(err.message)); }, []);
  const toggle = async (key, value) => {
    setS(prev => ({ ...prev, [key]: value }));
    try { setS(await saveAppSettings({ [key]: value })); } catch (err) { setError(err.message); }
  };
  const row = (key, label, hint) => (
    <div className="settings-row" key={key}>
      <div className="settings-label">{label}</div>
      <div className="settings-field">
        <label className="check-line">
          <input type="checkbox" checked={!!s?.[key]} disabled={!s} onChange={e => toggle(key, e.target.checked)} />
          {hint}
        </label>
      </div>
    </div>
  );
  return (
    <section className="settings-section" aria-labelledby="settings-app">
      <h2 id="settings-app">App</h2>
      {error && <div className="error-banner">{error}</div>}
      <div className="settings-row">
        <div className="settings-label"><label htmlFor="settings-theme">Theme</label></div>
        <div className="settings-field">
          <select id="settings-theme" value={s?.theme || 'system'} disabled={!s} onChange={e => toggle('theme', e.target.value)}>
            <option value="system">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <span className="settings-hint">Match system follows the light or dark setting in Windows.</span>
        </div>
      </div>
      {row('keepInTray', 'Tray', 'Keep running in the tray when the window is closed, so scheduled searches run and email is checked (on by default while a person has a search schedule or a mailbox)')}
      {row('startAtLogin', 'Start at sign-in', 'Start JobTracker in the tray when you sign in to Windows')}
      {row('catchUp', 'Catch-up searches', 'When JobTracker starts after a scheduled time it missed today, run that search then')}
      {onRunSetup && (
        <div className="settings-row">
          <div className="settings-label">Setup</div>
          <div className="settings-field">
            <div className="settings-actions-inline"><button type="button" className="clear-btn" onClick={onRunSetup}>Run setup again</button></div>
            <span className="settings-hint">Goes through the name, AI, resume and job search of the selected person. What you already have is kept.</span>
          </div>
        </div>
      )}
      {s && <UpdateRow version={s.version} packaged={s.packaged} />}
    </section>
  );
}

/** Settings → Applying: the answer to the assistant's one-time question, for the whole app. Saves itself. */
export function PageCodeSetting() {
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState('');
  const show = s => setValue(s.allowPageCode == null ? 'ask' : s.allowPageCode ? 'allow' : 'never');
  useEffect(() => { fetchAppSettings().then(show).catch(err => setError(err.message)); }, []);
  const save = v => {
    setError('');
    saveAppSettings({ allowPageCode: v === 'ask' ? null : v === 'allow' }).then(show).catch(err => setError(err.message));
  };
  return (
    <div className="settings-row">
      <label htmlFor="settings-page-code">Code on application pages</label>
      <div className="settings-field">
        <select id="settings-page-code" value={value ?? 'ask'} disabled={value == null} onChange={e => save(e.target.value)}>
          <option value="ask">Ask the first time</option>
          <option value="allow">Always allow</option>
          <option value="never">Never allow</option>
        </select>
        <span className="settings-hint">
          Whether Claude may run code it writes to read and fill in application forms. Some forms don't work well without it.
          Applies to everyone in this app, and is saved right away.
        </span>
        {error && <span className="settings-warn">⚠ {error}</span>}
      </div>
    </div>
  );
}
