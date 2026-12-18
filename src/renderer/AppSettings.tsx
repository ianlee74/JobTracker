import { useEffect, useState } from 'react';
import { fetchMcpStatus, fetchDesktopPreview, connectMcp } from './api';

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

export default function AppSettings() {
  return (
    <div className="settings-form-page app-settings">
      <header className="settings-head">
        <h2 className="settings-app-title">App settings</h2>
        <p className="settings-intro">These apply to the whole app, for every person.</p>
      </header>
      <McpSection />
    </div>
  );
}
