'use client';

import { useRef, type ChangeEvent } from 'react';
import ThemeToggle from '../ThemeToggle.tsx';
import { toolbarActions, type CockpitMode } from './Toolbar.actions.ts';

export interface ToolbarProps {
  mode: CockpitMode;
  hasImage: boolean;
  searchQuery: string;
  syncMessage?: string;
  onSearchChange: (value: string) => void;
  onAction: (id: string) => void;
}

const CAPTURE_BADGES = ['X-Ray Sensor', 'Camera', 'Panorama'] as const;

export default function Toolbar({
  mode,
  hasImage,
  searchQuery,
  syncMessage,
  onSearchChange,
  onAction,
}: ToolbarProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const actions = toolbarActions(mode, hasImage);

  function handleSearch(event: ChangeEvent<HTMLInputElement>) {
    onSearchChange(event.target.value);
  }

  return (
    <header className="ds-glass sticky top-0 z-30 rounded-2xl px-3 py-2.5" aria-label="Clinical toolbar">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-1 flex items-center gap-2 px-1">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-clinical-accent/20 text-sm font-bold text-clinical-accent">
            DS
          </span>
          <div className="hidden sm:block">
            <p className="text-sm font-semibold leading-tight text-clinical-ink">DS Viewer</p>
            <p className="ds-floating-label leading-tight">Clinical workstation</p>
          </div>
        </div>

        <div className="flex flex-1 flex-wrap items-center gap-1" role="group" aria-label="Study tools">
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              title={action.title}
              aria-label={action.label}
              disabled={action.disabled}
              onClick={() => {
                if (action.id === 'search') searchRef.current?.focus();
                onAction(action.id);
              }}
              className="ds-rim grid h-8 w-8 place-items-center rounded-lg text-sm text-clinical-ink outline-none transition hover:border-clinical-accent hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-clinical-rim"
            >
              {action.glyph}
            </button>
          ))}
        </div>

        <div className="hidden flex-wrap items-center gap-1.5 xl:flex" aria-label="Capture mode">
          {CAPTURE_BADGES.map(badge => (
            <span
              key={badge}
              className="rounded-full border border-clinical-accent/30 bg-clinical-accent/10 px-2 py-1 text-[0.65rem] font-medium text-clinical-accent"
            >
              {badge}
            </span>
          ))}
        </div>

        <input
          ref={searchRef}
          type="search"
          value={searchQuery}
          onChange={handleSearch}
          placeholder="Search studies"
          aria-label="Search studies"
          className="ds-rim h-8 w-36 rounded-lg bg-clinical-surface/60 px-3 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent sm:w-52"
        />
        <ThemeToggle />
      </div>

      {syncMessage && (
        <p className="ds-floating-label mt-1.5 px-1" aria-live="polite">{syncMessage}</p>
      )}
    </header>
  );
}
