import { useEffect } from 'react';
import { useSession } from './session';

/** Applies the chosen theme to <html>; "system" follows the device. */
export function useTheme() {
  const theme = useSession((s) => s.settings.reader.theme);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const resolved = theme === 'system' ? (mq.matches ? 'dark' : 'light') : theme;
      document.documentElement.dataset.theme = resolved;
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}
