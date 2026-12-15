import { create } from 'zustand';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const useInstall = create<{ prompt: BeforeInstallPromptEvent | null; installed: boolean; updateReady: (() => void) | null }>(() => ({ prompt: null, installed: isStandalone(), updateReady: null }));

export function listenForInstall() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    useInstall.setState({ prompt: e as BeforeInstallPromptEvent });
  });
  window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null, installed: true }));
}

/** Registers the service worker and surfaces "a new version is available". */
export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const offer = (worker: ServiceWorker) =>
      useInstall.setState({
        updateReady: () => {
          worker.postMessage({ type: 'SKIP_WAITING' });
        },
      });
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
      });
    });
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloaded || !useInstall.getState().updateReady) return;
      reloaded = true;
      location.reload();
    });
    setInterval(() => void reg.update().catch(() => {}), 60 * 60 * 1000);
  } catch {
    /* offline support is optional */
  }
}
