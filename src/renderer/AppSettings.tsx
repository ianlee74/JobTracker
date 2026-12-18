import { useEffect, useState } from 'react';
import { fetchMcpStatus, fetchDesktopPreview, connectMcp, fetchProviders, saveProviders, saveProviderKey, fetchProviderModels } from './api';

// Settings that apply to the whole app rather than the selected person. Each section keeps the
// Settings page's look (settings-section / settings-row).

function McpSection() {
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

function AiSection() {
  const [state, setState] = useState<any>(null);
  const [error, setError] = useState<any>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);

  useEffect(() => { fetchProviders().then(setState).catch(err => setError(err.message)); }, []);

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

export default function AppSettings() {
  return (
    <div className="settings-form-page app-settings">
      <header className="settings-head">
        <h2 className="settings-app-title">App settings</h2>
        <p className="settings-intro">These apply to the whole app, for every person.</p>
      </header>
      <AiSection />
      <McpSection />
    </div>
  );
}
