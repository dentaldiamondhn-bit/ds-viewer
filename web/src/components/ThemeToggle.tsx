'use client';

import { useEffect, useState } from 'react';
import { applyTheme, readStoredTheme, toggleStoredTheme, type Theme } from './cockpit/theme.ts';

/** Dark-first theme toggle. The stored choice is read after hydration. */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    const restored = readStoredTheme();
    applyTheme(restored);
    setTheme(restored);
  }, []);

  function toggle() {
    const next = toggleStoredTheme();
    setTheme(next);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('ds-viewer-theme-changed', { detail: next }));
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Cambiar a modo ${theme === 'dark' ? 'claro' : 'oscuro'}`}
      aria-pressed={theme === 'dark'}
      className="shrink-0 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white outline-none ring-1 ring-inset ring-white/20 transition hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/70"
    >
      {theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
    </button>
  );
}
