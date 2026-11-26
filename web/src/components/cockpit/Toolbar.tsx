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
}: ToolbarProps) {
  const actions = toolbarActions(mode, hasImage);

  function handleSearch(event: ChangeEvent<HTMLInputElement>) {
    onSearchChange(event.target.value);
  }

  return (
    <header className={TOOLBAR_CLASSES} aria-label="Clinical toolbar">
      <div className="flex shrink-0 items-center gap-2 px-1">
        <span className="grid h-[34px] w-[34px] place-items-center rounded-lg bg-clinical-accent/20 text-sm font-bold text-clinical-accent">
          DS
        </span>
        <div className="hidden sm:block">
          <p className="text-sm font-semibold leading-tight text-clinical-ink">DS Viewer</p>
          <p className="ds-floating-label leading-tight">Clinical workstation</p>
        </div>
      </div>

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
                      ? 'border-clinical-accent bg-clinical-accent/20 text-clinical-accent ring-1 ring-clinical-accent/50'
                      : ''
                  }`}
                >
                  {action.glyph}
                  {action.id === 'capture-sensor' && (
                    <span
                      className="absolute -right-1 -top-1 rounded-full bg-clinical-accent px-1 text-[0.55rem] font-bold leading-[1.1] text-white"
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
        className="ds-rim ml-auto hidden h-8 w-36 shrink-0 rounded-lg bg-clinical-surface/60 px-3 text-xs text-clinical-ink outline-none placeholder:text-clinical-muted focus:border-clinical-accent sm:block xl:w-52"
      />

      {syncMessage && (
        <p className="ds-floating-label hidden min-w-0 max-w-[18rem] truncate lg:block" aria-live="polite">
          {syncMessage}
        </p>
      )}

      <ThemeToggle />
    </header>
  );
}
