import { createRoot } from 'react-dom/client';
import App from './App';
import TitleBar from './TitleBar';
import ErrorBoundary from './ErrorBoundary';
import './styles.css';
import './jobs.css';
import './titlebar.css';

// The title bar stays outside the error boundary: a crash in App can never take the window's
// close and full-screen buttons with it.
createRoot(document.getElementById('root')!).render(
  <div className="window-root">
    <TitleBar />
    <div className="window-body">
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </div>
  </div>
);
