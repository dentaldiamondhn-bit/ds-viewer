'use client';

import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { COCKPIT_MENUBAR_CLASSES } from './layoutClasses.ts';
import { MENUS } from './MenuBar.commands.ts';
import { allCommands, statusMessageFor, type CockpitMode } from './Toolbar.actions.ts';

export interface MenuBarProps {
  mode: CockpitMode;
  hasImage: boolean;
  onAction: (id: string) => void;
}

/** Hand-rolled accessible application menus; no new UI dependencies. */
export default function MenuBar({ mode, hasImage, onAction }: MenuBarProps) {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const commands = allCommands(mode, hasImage);

  useEffect(() => {
    if (!openMenu) return;

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) setOpenMenu(null);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpenMenu(null);
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  return (
    <nav ref={containerRef} className={COCKPIT_MENUBAR_CLASSES} aria-label="Application menu">
      {MENUS.map((menu, menuIndex) => {
        const isOpen = openMenu === menu.label;
        const menuId = `${baseId}-menu-${menuIndex}`;

        return (
          <div key={menu.label} className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              aria-controls={isOpen ? menuId : undefined}
              onClick={() => setOpenMenu(isOpen ? null : menu.label)}
              className={`ds-rim rounded-lg px-2.5 py-1 text-xs font-medium text-clinical-ink outline-none transition hover:border-clinical-accent hover:bg-clinical-accent/10 focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                isOpen ? 'border-clinical-accent bg-clinical-accent/15 text-clinical-accent' : ''
              }`}
            >
              {menu.label}
            </button>

            {isOpen && (
              <div
                id={menuId}
                role="menu"
                aria-label={menu.label}
                className="ds-glass absolute left-0 top-full z-40 mt-1 min-w-[15rem] rounded-xl p-1.5 shadow-glass"
              >
                {menu.items.map((item, itemIndex) => {
                  const command = commands.find(candidate => candidate.id === item.actionId);
                  const status = statusMessageFor(item.actionId, mode, hasImage);
                  const unavailable = status !== '' || command?.disabled === true;
                  const showSection = Boolean(
                    item.section
                    && (itemIndex === 0 || menu.items[itemIndex - 1]?.section !== item.section),
                  );

                  return (
                    <Fragment key={item.actionId}>
                      {showSection && (
                        <p
                          role="presentation"
                          className="px-2.5 pb-1 pt-1.5 text-[0.6rem] font-semibold uppercase tracking-widest text-clinical-muted"
                        >
                          {item.section}
                        </p>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        title={command?.title ?? item.label}
                        aria-disabled={unavailable ? true : undefined}
                        onClick={() => {
                          onAction(item.actionId);
                          setOpenMenu(null);
                        }}
                        className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs text-clinical-ink outline-none transition hover:bg-clinical-accent/10 focus-visible:bg-clinical-accent/15 focus-visible:ring-2 focus-visible:ring-clinical-accent ${
                          unavailable ? 'opacity-70' : ''
                        }`}
                      >
                        <span>{item.label}</span>
                        {status && <span className="ds-floating-label shrink-0">Unavailable</span>}
                      </button>
                    </Fragment>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
