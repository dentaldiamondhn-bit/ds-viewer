/** Shared dark-first theme helpers for the toolbar and Tools menu. */

export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'ds-viewer-theme';

/** Tailwind's `darkMode: 'class'` keys off this one class on <html>. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/** Storage may be blocked, so every read falls back to the dark-first default. */
export function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'dark';
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

/** Toggle, apply and persist the choice; returns the newly active theme. */
export function toggleStoredTheme(): Theme {
  const next: Theme = readStoredTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Persistence is best-effort; the class already reflects the choice.
    }
  }
  return next;
}
