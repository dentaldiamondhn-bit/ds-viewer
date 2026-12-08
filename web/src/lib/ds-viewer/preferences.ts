/** Local-first user preferences with localStorage paint and debounced Supabase mirror. */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ToothNotation } from './notation.ts';
import type { Dentition } from './tlocation.ts';
import { DEFAULT_PANEL_SIZES, PANEL_STORAGE_KEY, parsePanelSizes, type PanelSizes } from '../../components/cockpit/layoutClasses.ts';
import { readStoredTheme, type Theme } from '../../components/cockpit/theme.ts';

export type ViewSettings = {
  theme: Theme;
  reverseOrder: boolean;
  notation: ToothNotation;
  dentition: Dentition;
  imageInspectorCollapsed: boolean;
  leftVisible: boolean;
  rightVisible: boolean;
  odontogramVisible: boolean;
  tiled: boolean;
};

export type UserPreferences = {
  viewSettings: ViewSettings;
  panelSizes: PanelSizes;
};

export const VIEW_SETTINGS_STORAGE_KEY = 'ds-viewer.view-settings.v1';
export const PREFERENCES_DEBOUNCE_MS = 500;

export const DEFAULT_VIEW_SETTINGS: ViewSettings = {
  theme: 'dark',
  reverseOrder: false,
  notation: 'fdi',
  dentition: 'permanent',
  imageInspectorCollapsed: false,
  leftVisible: true,
  rightVisible: true,
  odontogramVisible: true,
  tiled: false,
};

export function defaultPreferences(): UserPreferences {
  return { viewSettings: { ...DEFAULT_VIEW_SETTINGS }, panelSizes: { ...DEFAULT_PANEL_SIZES } };
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asTheme(value: unknown, fallback: Theme): Theme {
  return value === 'light' || value === 'dark' ? value : fallback;
}

function asNotation(value: unknown, fallback: ToothNotation): ToothNotation {
  return value === 'ch' || value === 'fdi' || value === 'universal' ? value : fallback;
}

function asDentition(value: unknown, fallback: Dentition): Dentition {
  return value === 'permanent' || value === 'legacy-deciduous' ? value : fallback;
}

export function parseViewSettings(raw: string | null): ViewSettings {
  const base = { ...DEFAULT_VIEW_SETTINGS, theme: readStoredTheme() };
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<ViewSettings>;
    return {
      theme: asTheme(parsed.theme, base.theme),
      reverseOrder: asBoolean(parsed.reverseOrder, base.reverseOrder),
      notation: asNotation(parsed.notation, base.notation),
      dentition: asDentition(parsed.dentition, base.dentition),
      imageInspectorCollapsed: asBoolean(parsed.imageInspectorCollapsed, base.imageInspectorCollapsed),
      leftVisible: asBoolean(parsed.leftVisible, base.leftVisible),
      rightVisible: asBoolean(parsed.rightVisible, base.rightVisible),
      odontogramVisible: asBoolean(parsed.odontogramVisible, base.odontogramVisible),
      tiled: asBoolean(parsed.tiled, base.tiled),
    };
  } catch {
    return base;
  }
}

export function readStoredPreferences(): UserPreferences {
  if (typeof window === 'undefined') return defaultPreferences();
  try {
    return {
      viewSettings: parseViewSettings(window.localStorage.getItem(VIEW_SETTINGS_STORAGE_KEY)),
      panelSizes: parsePanelSizes(window.localStorage.getItem(PANEL_STORAGE_KEY)),
    };
  } catch {
    return defaultPreferences();
  }
}

export function writeStoredPreferences(prefs: UserPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIEW_SETTINGS_STORAGE_KEY, JSON.stringify(prefs.viewSettings));
    window.localStorage.setItem(PANEL_STORAGE_KEY, JSON.stringify(prefs.panelSizes));
    window.localStorage.setItem('ds-viewer-theme', prefs.viewSettings.theme);
  } catch {
    // best-effort
  }
}

function mergePreferences(remote: unknown, local: UserPreferences): UserPreferences {
  if (!remote || typeof remote !== 'object') return local;
  const row = remote as { view_settings?: unknown; panel_sizes?: unknown };
  const view = row.view_settings && typeof row.view_settings === 'object'
    ? parseViewSettings(JSON.stringify(row.view_settings))
    : local.viewSettings;
  const panelSizes = row.panel_sizes && typeof row.panel_sizes === 'object'
    ? parsePanelSizes(JSON.stringify(row.panel_sizes))
    : local.panelSizes;
  return { viewSettings: view, panelSizes };
}

export async function loadUserPreferences(
  client: SupabaseClient | null,
  userId: string | null | undefined,
): Promise<UserPreferences> {
  const local = readStoredPreferences();
  if (!client || !userId) return local;
  const { data, error } = await client
    .from('ds_viewer_user_preferences')
    .select('view_settings,panel_sizes')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return local;
  const merged = mergePreferences(data, local);
  writeStoredPreferences(merged);
  return merged;
}

export async function saveUserPreferences(
  client: SupabaseClient | null,
  userId: string | null | undefined,
  prefs: UserPreferences,
): Promise<void> {
  writeStoredPreferences(prefs);
  if (!client || !userId) return;
  await client.from('ds_viewer_user_preferences').upsert({
    user_id: userId,
    view_settings: prefs.viewSettings,
    panel_sizes: prefs.panelSizes,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'user_id' });
}

export function createPreferencesSaver(client: SupabaseClient | null, userId: string | null | undefined) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let latest: UserPreferences | null = null;
  return {
    schedule(prefs: UserPreferences) {
      latest = prefs;
      writeStoredPreferences(prefs);
      if (!client || !userId) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const snapshot = latest;
        if (snapshot) void saveUserPreferences(client, userId, snapshot);
      }, PREFERENCES_DEBOUNCE_MS);
    },
    flush() {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (latest && client && userId) void saveUserPreferences(client, userId, latest);
    },
  };
}
