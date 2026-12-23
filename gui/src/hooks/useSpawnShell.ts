import { useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { expectTab, stopExpectingTab } from '../lib/ptyBuffers';
import { SupportingTerminal } from '../types';

/**
 * Spawn a supporting terminal for a session and open its tab.
 *
 * Resolves with the new terminal's id so a caller that needs to act on the tab
 * it just created — `useSplitPane`, which puts it in a new pane — can address
 * it as `-terminalId` without racing the store update.
 */
export function useSpawnShell() {
  // getState() rather than subscribing via useDomainStore(): actions are
  // stable for the store's lifetime, so subscribing would only over-render
  // the caller on every domain mutation for no benefit.
  return useCallback(async (sessionId: number): Promise<number> => {
    const terminalId = await invoke<number>('spawn_shell', { sessionId });
    // Claim the tab now, not at `openTab` below: the store seeding in between
    // is another IPC round trip and the shell's first prompt can land inside
    // it, so `ptyBuffers` needs the claim before then to avoid dropping bytes.
    // The backend assigns the terminal id, so this can't claim before spawn;
    // the small uncovered window is covered by the reattach replay the pane
    // requests on mount.
    expectTab(-terminalId);
    // The claim is only cleared by the tab arriving (see `setOpenTabs`), so a
    // rejection before `openTab` would buffer this shell's output to the 2 MB
    // per-tab cap for the rest of the run with no tab to drain it.
    try {
      // Seed the store before openTab: with openTab first, the terminal isn't
      // in supportingTerminals yet, getProjectForTab returns null, and the
      // App.tsx effect would redirect activeTabId back to the session tab.
      const updated = await invoke<SupportingTerminal[]>('list_supporting_terminals', {
        sessionId,
      });
      const store = useDomainStore.getState();
      const merged = [
        ...store.supportingTerminals.filter((t) => t.session_id !== sessionId),
        ...updated,
      ];
      store.setSupportingTerminals(merged);
      store.openTab(-terminalId);
    } catch (err) {
      stopExpectingTab(-terminalId);
      throw err;
    }
    return terminalId;
  }, []);
}
