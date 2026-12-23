import { useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { TabId } from '../types';
import { indexById } from '../lib/byId';
import { closeSessionImpl } from '../lib/closeSessionImpl';
import { notifyError } from '../lib/notifications';
import { confirmCloseSession } from '../lib/confirmCloseSession';
import { busyTerminalJobs, jobsLabel } from '../lib/terminalJobs';

export function useCloseTab() {
  const inFlight = useRef(new Set<number>());

  return useCallback(async (tabId: TabId) => {
    // Concurrency guard — ignore double-clicks while a close is in progress
    if (inFlight.current.has(tabId)) return;
    inFlight.current.add(tabId);

    try {
      const state = useDomainStore.getState();
      const { activeTabs, supportingTerminals } = state;

      // ── 1. Identify the session for this tab ──────────────────────────────
      let sessionId: number | null = null;
      if (tabId > 0) {
        sessionId = tabId;
      } else {
        const terminal = indexById(supportingTerminals).get(-tabId);
        sessionId = terminal?.session_id ?? null;
      }

      // Unknown tab (stale state) — just remove it from the tab strip
      if (sessionId === null) {
        useDomainStore.getState().closeTab(tabId);
        return;
      }

      // ── 2. Find all open tabs for this session ────────────────────────────
      const sessionTerminals = supportingTerminals.filter((t) => t.session_id === sessionId);
      const sessionTerminalTabIds = sessionTerminals.map((t) => -t.id as TabId);
      const tabsForSession = activeTabs.filter(
        (id) => id === sessionId || sessionTerminalTabIds.includes(id),
      );

      // ── 3a. Last tab — close the entire session via shared impl ──────────
      if (tabsForSession.length === 1) {
        await closeSessionImpl(sessionId);
        return;
      }

      // ── 3b. Not last — closing a terminal tab ─────────────────────────────
      if (tabId < 0) {
        const terminalId = -tabId;
        // A job in the foreground is what the user would lose; a shell at
        // its prompt closes without asking.
        const jobs = await busyTerminalJobs([terminalId]);
        if (jobs.length > 0 && !(await confirmCloseSession([], jobsLabel(jobs), 'terminal'))) {
          return;
        }
        // Returns rather than rethrows, for the reason `closeSessionImpl`
        // does: no caller awaits this, so a rethrow only produced an unhandled
        // rejection — and the store writes below must not retire a terminal
        // the backend still holds.
        try {
          await invoke('close_supporting_terminal', { terminalId });
        } catch (err) {
          notifyError('Failed to close terminal', err);
          return;
        }
        const store = useDomainStore.getState();
        store.closeTab(tabId);
        store.setSupportingTerminals(store.supportingTerminals.filter((t) => t.id !== terminalId));
        return;
      }

      // ── 3c. Not last — closing the session tab (terminals still open) ─────
      useDomainStore.getState().closeTab(tabId);
    } finally {
      inFlight.current.delete(tabId);
    }
  }, []); // stable — reads live state via getState() on every call
}
