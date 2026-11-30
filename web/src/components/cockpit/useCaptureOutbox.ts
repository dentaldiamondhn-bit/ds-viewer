'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  captureQueueCounts,
  installCaptureSyncTriggers,
  requestCaptureOutboxDrain,
} from '../../lib/ds-viewer/captureSync.ts';
import { openViewerDb } from '../../lib/ds-viewer/db.ts';

export interface CaptureOutboxState {
  pending: number;
  failed: number;
  syncing: boolean;
  retry: () => void;
}

/**
 * Thin cockpit adapter over the lib-owned capture worker. Draining never
 * blocks rendering: the badge is refreshed after each attempt.
 */
export function useCaptureOutbox(enabled: boolean): CaptureOutboxState {
  const [counts, setCounts] = useState({ pending: 0, failed: 0 });
  const [syncing, setSyncing] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setCounts(await captureQueueCounts(openViewerDb()));
    } catch {
      // Offline: keep the last known counts.
    }
  }, []);

  const runDrain = useCallback(async () => {
    if (!enabled) return;
    setSyncing(true);
    try {
      await requestCaptureOutboxDrain();
    } catch {
      // Best effort only; failed writes stay queued for the next trigger.
    } finally {
      setSyncing(false);
      await refresh();
    }
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled) return;
    void runDrain();
    const cleanup = installCaptureSyncTriggers({ drain: () => runDrain() });
    return () => {
      cleanup();
    };
  }, [enabled, runDrain]);

  const retry = useCallback(() => { void runDrain(); }, [runDrain]);

  return { ...counts, syncing, retry };
}
