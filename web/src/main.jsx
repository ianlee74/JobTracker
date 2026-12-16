import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import AuthGate from './AuthGate.jsx';
import './styles.css';
import './jobs.css';

createRoot(document.getElementById('root')).render(
  <AuthGate>
    <App />
  </AuthGate>
);
