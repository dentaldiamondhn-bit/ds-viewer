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
    setTheme(toggleStoredTheme());
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
      aria-pressed={theme === 'dark'}
      className="ds-glass ds-rim shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
    >
      {theme === 'dark' ? 'Light mode' : 'Dark mode'}
    </button>
  );
}
