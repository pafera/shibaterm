import { useCallback, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isMainWindow } from '../lib/appWindow';
import { TabId } from '../types';
import { logRejection } from '../lib/diagnosticLog';

/** Coalesce a burst of tab mutations (a reshuffle, a run of closes) into one write. */
const PERSIST_DEBOUNCE_MS = 500;

/**
 * Persist the open session-tab order whenever it changes.
 *
 * Returns `openGate`, which startup restore must call on *every* exit from
 * the restoring pass (success, IPC failure, or superseded scan alike).
 * Until called this hook writes nothing: `save_tab_order` is a full replace
 * (NULLs every stored `tab_position` first), so persisting a partial
 * mid-restore `activeTabs` would destroy the layout being read. Opening the
 * gate early is safe — a restore that died before its first `openTab` leaves
 * `activeTabs` empty, whose join key already equals the initial
 * `lastPersisted`, so nothing writes until the user opens a tab themselves.
 *
 * Only positive ids are persisted — supporting terminals re-group under
 * their parent session on restart.
 *
 * Only the `main` window persists: `save_tab_order` replaces one global list, so a second
 * window writing its own tab set would silently wipe the main window's layout until the next
 * launch.
 */
export function useTabOrderPersistence(activeTabs: TabId[]): { openGate: () => void } {
  const gateOpenRef = useRef(false);
  // Last order we persisted, comma-joined, so an unchanged set is a cheap
  // string compare rather than a redundant IPC round-trip.
  const lastPersistedRef = useRef<string>('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Which write is the newest. A slow call that resolves after a later one must
  // not claim the stored order is its own — the layout on disk is the last one
  // that arrived, not the last one that answered.
  const writeSeqRef = useRef(0);

  useEffect(() => {
    if (!gateOpenRef.current) return;
    if (!isMainWindow()) return;
    const openSessionIds = activeTabs.filter((id) => id > 0);
    const key = openSessionIds.join(',');
    if (key === lastPersistedRef.current) return;

    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const positions: [number, number][] = openSessionIds.map((id, index) => [id, index]);
      const seq = ++writeSeqRef.current;
      // Marked persisted only once the write lands, so a rejected call
      // leaves the guard alone and the next tab change retries it.
      invoke('save_tab_order', { positions })
        .then(() => {
          if (seq === writeSeqRef.current) lastPersistedRef.current = key;
        })
        .catch(logRejection('save_tab_order'));
    }, PERSIST_DEBOUNCE_MS);

    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [activeTabs]);

  const openGate = useCallback(() => {
    gateOpenRef.current = true;
  }, []);

  return { openGate };
}
