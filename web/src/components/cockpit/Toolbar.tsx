'use client';

import { Fragment, type ChangeEvent, type RefObject } from 'react';
import ThemeToggle from '../ThemeToggle.tsx';
import {
  TOOLBAR_BUTTON_CLASSES,
  TOOLBAR_CLASSES,
  TOOLBAR_DIVIDER_CLASSES,
} from './layoutClasses.ts';
import {
  toolbarActions,
  type CockpitMode,
  type ToolbarActionGroup,
} from './Toolbar.actions.ts';

export interface ToolbarProps {
  mode: CockpitMode;
  hasImage: boolean;
  searchQuery: string;
  syncMessage?: string;
  searchRef: RefObject<HTMLInputElement | null>;
  onSearchChange: (value: string) => void;
  onAction: (id: string) => void;
  /** Capture outbox badge, docked into the top-right status cluster. */
  outbox?: {
    pending: number;
    failed: number;
    syncing: boolean;
    onRetry: () => void;
  };
}

const GROUPS: readonly Exclude<ToolbarActionGroup, 'menu-only'>[] = [
  'patient',
  'viewing',
  'capture',
];

const GROUP_LABELS: Record<Exclude<ToolbarActionGroup, 'menu-only'>, string> = {
  patient: 'Patient and study actions',
  viewing: 'Viewing and editor actions',
  capture: 'Capture and output actions',
};

export default function Toolbar({
  mode,
  hasImage,
  searchQuery,
  syncMessage,
  searchRef,
  onSearchChange,
  onAction,
  outbox,
}: ToolbarProps) {
  const actions = toolbarActions(mode, hasImage);

  function handleSearch(event: ChangeEvent<HTMLInputElement>) {
    onSearchChange(event.target.value);
  }

  return (
    <header className={TOOLBAR_CLASSES} aria-label="Clinical toolbar">
      {GROUPS.map((group, groupIndex) => (
        <Fragment key={group}>
          {groupIndex > 0 && <span className={TOOLBAR_DIVIDER_CLASSES} aria-hidden="true" />}
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label={GROUP_LABELS[group]}>
            {actions
              .filter(action => action.group === group)
              .map(action => (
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
                  className={`${TOOLBAR_BUTTON_CLASSES} ${
                    action.id === 'capture-sensor'
                      ? 'bg-white/25 text-sky-50 ring-1 ring-sky-200/70'
                      : ''
                  }`}
                >
                  {action.glyph}
                  {action.id === 'capture-sensor' && (
                    <span
                      className="absolute -right-1 -top-1 rounded-full bg-sky-200 px-1 text-[0.55rem] font-bold leading-[1.1] text-[#0f3f7a]"
                      aria-hidden="true"
                    >
                      ON
                    </span>
                  )}
                </button>
              ))}
          </div>
        </Fragment>
      ))}

      <input
        ref={searchRef}
        type="search"
        value={searchQuery}
        onChange={handleSearch}
        placeholder="Search studies"
        aria-label="Search studies"
        className="ml-auto hidden h-8 w-36 shrink-0 rounded-lg bg-white/10 px-3 text-xs text-white outline-none ring-1 ring-inset ring-white/20 placeholder:text-white/60 focus:bg-white/20 focus:ring-white/50 sm:block xl:w-52"
      />

      {syncMessage && (
        <p className="hidden min-w-0 max-w-[18rem] break-words text-[0.7rem] text-sky-100/90 lg:block" aria-live="polite">
          {syncMessage}
        </p>
      )}

      {outbox && (
        <div
          className="ds-glass ds-rim flex items-center gap-2 rounded-lg px-3 py-2 text-xs text-clinical-ink"
          aria-label="Capture outbox"
        >
          <span data-testid="capture-outbox-status">
            {outbox.syncing ? 'Uploading captures…' : `${outbox.pending} queued · ${outbox.failed} failed`}
          </span>
          {outbox.pending + outbox.failed > 0 && (
            <button
              type="button"
              onClick={outbox.onRetry}
              disabled={outbox.syncing}
              className="rounded border border-current px-2 py-1 disabled:opacity-40"
            >
              Retry sync
            </button>
          )}
        </div>
      )}

      <ThemeToggle />
    </header>
  );
}
