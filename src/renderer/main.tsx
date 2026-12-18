import { createRoot } from 'react-dom/client';
import App from './App';
import TitleBar from './TitleBar';
import './styles.css';
import './jobs.css';
import './titlebar.css';

createRoot(document.getElementById('root')!).render(
  <div className="window-root">
    <TitleBar />
    <div className="window-body">
      <App />
    </div>
  </div>
);
