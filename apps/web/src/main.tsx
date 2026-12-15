import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import App from './App';
import { startSession } from './lib/session';
import { startSignOutSync } from './lib/signOut';
import { listenForInstall, registerServiceWorker } from './features/pwa/install';

startSession();
startSignOutSync();
listenForInstall();
void registerServiceWorker();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
