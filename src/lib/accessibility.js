import { useCallback, useEffect, useState } from 'react';

// Preferencias de accesibilidad guardadas en el navegador y aplicadas como clases en <html>.
// public/theme-init.js las aplica antes del primer pintado; este hook las mantiene sincronizadas.
const STORAGE_KEY = 'unitutor_a11y';
export const MAX_TEXT_SIZE = 3;
export const TEXT_SIZE_LABELS = ['100%', '112%', '125%', '137%'];

export const DEFAULT_A11Y = {
  textSize: 0,
  contrast: false,
  reduceMotion: false,
  spacing: false,
  links: false,
};

function leerPreferencias() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return {
      textSize: Math.max(0, Math.min(MAX_TEXT_SIZE, parseInt(raw.textSize, 10) || 0)),
      contrast: raw.contrast === true,
      reduceMotion: raw.reduceMotion === true,
      spacing: raw.spacing === true,
      links: raw.links === true,
    };
  } catch {
    return { ...DEFAULT_A11Y };
  }
}

function aplicarClases(prefs) {
  const html = document.documentElement;
  for (let i = 1; i <= MAX_TEXT_SIZE; i += 1) {
    html.classList.toggle(`a11y-text-${i}`, prefs.textSize === i);
  }
  html.classList.toggle('a11y-contrast', prefs.contrast);
  html.classList.toggle('a11y-reduce-motion', prefs.reduceMotion);
  html.classList.toggle('a11y-spacing', prefs.spacing);
  html.classList.toggle('a11y-links', prefs.links);
}

export function useAccessibility() {
  const [prefs, setPrefs] = useState(leerPreferencias);

  useEffect(() => {
    aplicarClases(prefs);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Sin almacenamiento disponible: solo se aplica en esta sesión
    }
  }, [prefs]);

  const update = useCallback((cambios) => setPrefs((prev) => ({ ...prev, ...cambios })), []);
  const reset = useCallback(() => setPrefs({ ...DEFAULT_A11Y }), []);
  const isDefault = Object.keys(DEFAULT_A11Y).every((k) => prefs[k] === DEFAULT_A11Y[k]);

  return { prefs, update, reset, isDefault };
}
