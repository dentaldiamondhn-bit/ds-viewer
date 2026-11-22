'use client';

import { useEffect, useState } from 'react';

type Theme = 'dark' | 'light';

const STORAGE_KEY = 'ds-viewer-theme';

function applyTheme(theme: Theme): void {
  // Tailwind's `darkMode: 'class'` and the tokens in layout.tsx both key off
  // this single class on <html>; radiograph surfaces keep their black backing.
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/** Dark-first theme toggle. The stored choice is read after hydration. */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('dark');

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      // Storage may be blocked; keep the dark-first default.
    }
    const restored: Theme = stored === 'light' ? 'light' : 'dark';
    applyTheme(restored);
    setTheme(restored);
  }, []);

  function toggle() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    applyTheme(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Persistence is best-effort; the class already reflects the choice.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
      aria-pressed={theme === 'dark'}
      className="ds-glass ds-rim rounded-lg px-3 py-1.5 text-xs font-medium text-clinical-ink outline-none transition hover:border-clinical-accent focus-visible:ring-2 focus-visible:ring-clinical-accent"
    >
      {theme === 'dark' ? 'Light mode' : 'Dark mode'}
    </button>
  );
}
