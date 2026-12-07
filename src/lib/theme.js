import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'unitutor_theme';

export function getInitialTheme() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // Ignorar errores de almacenamiento
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme, animate) {
  const root = document.documentElement;
  if (animate) {
    root.classList.add('theme-transition');
    window.setTimeout(() => root.classList.remove('theme-transition'), 500);
  }
  root.classList.toggle('light', theme === 'light');
  root.classList.toggle('dark', theme === 'dark');
}

/**
 * Tema claro/oscuro compartido por toda la app. Se sincroniza entre
 * componentes (y pestañas) mediante un evento y localStorage.
 */
export function useTheme() {
  const [theme, setThemeState] = useState(() =>
    document.documentElement.classList.contains('light') ? 'light' : getInitialTheme()
  );

  useEffect(() => {
    const sync = () =>
      setThemeState(document.documentElement.classList.contains('light') ? 'light' : 'dark');
    const onStorage = (e) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        applyTheme(e.newValue, true);
        sync();
      }
    };
    window.addEventListener('unitutor-theme', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('unitutor-theme', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const setTheme = useCallback((next) => {
    applyTheme(next, true);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignorar errores de almacenamiento
    }
    setThemeState(next);
    window.dispatchEvent(new Event('unitutor-theme'));
  }, []);

  const toggleTheme = useCallback(
    () => setTheme(document.documentElement.classList.contains('light') ? 'dark' : 'light'),
    [setTheme]
  );

  return { theme, setTheme, toggleTheme };
}
