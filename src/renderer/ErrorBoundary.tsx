import { Component, type ReactNode } from 'react';

/**
 * The last resort for a render error in App: instead of React unmounting the whole page (a blank
 * window), this shows what went wrong with Reload and Copy details. The title bar sits outside
 * it, so the window buttons and the full-screen toggle keep working.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; copied: string }> {
  state = { error: null as Error | null, copied: '' };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('JobTracker render error:', error, info?.componentStack);
  }

  copy = () => {
    const e = this.state.error;
    const text = `${e?.message ?? e}\n\n${e?.stack ?? ''}`;
    navigator.clipboard.writeText(text).then(
      () => this.setState({ copied: 'Copied.' }),
      () => this.setState({ copied: "Couldn't copy." })
    );
  };

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    const message = String(error?.message || error).slice(0, 2000);
    return (
      <div className="error-screen" role="alert">
        <h1>Something went wrong</h1>
        <p>JobTracker hit an error and stopped drawing this page. Your data is saved.</p>
        <pre>{message}</pre>
        <div className="error-actions">
          <button type="button" className="primary-btn" onClick={() => location.reload()}>Reload</button>
          <button type="button" className="clear-btn" onClick={this.copy}>Copy details</button>
        </div>
        {copied && <p role="status">{copied}</p>}
      </div>
    );
  }
}
