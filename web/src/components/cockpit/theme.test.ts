import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTheme, readStoredTheme, toggleStoredTheme } from './theme.ts';

test('theme helpers are safe to import outside the browser', () => {
  assert.doesNotThrow(() => applyTheme('dark'));
  assert.equal(readStoredTheme(), 'dark');
});

test('toggleStoredTheme flips the dark-first default when storage is unavailable', () => {
  assert.equal(toggleStoredTheme(), 'light');
});
