import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { notifyError } from '../lib/notifications';
import { spawnPtyForTab } from '../lib/ptySpawn';

/**
 * Open (and resume) the supporting-terminal tabs of the selected session.
 *
 * Declarative on `selectedSessionId` so every path into a session (sidebar
 * click, keyboard nav, command palette, startup restore) gets the same
 * behaviour. Reads the store via `getState()` rather than subscribing: must
 * fire only on selection change, not on every `supportingTerminals` mutation
 * (which would re-issue `resume_supporting_terminal` for already-open tabs).
 */
export function useSessionTerminalTabs(selectedSessionId: number | null): void {
  // Terminals whose resume is in flight — `activeTabs` only gets the tab once
  // the process exists, so this is what stops a re-select mid-round-trip from
  // resuming the same terminal twice.
  const resumingRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    if (selectedSessionId === null) return;
    const store = useDomainStore.getState();
    const resuming = resumingRef.current;
    for (const t of store.supportingTerminals.filter((t) => t.session_id === selectedSessionId)) {
      if (store.activeTabs.includes(-t.id) || resuming.has(t.id)) continue;
      resuming.add(t.id);
      spawnPtyForTab(-t.id, () =>
        invoke('resume_supporting_terminal', {
          terminalId: t.id,
          sessionId: selectedSessionId,
        }),
      )
        .then(
          // Open the tab only once a process is behind it — the parent session
          // stays live through a failed resume, so an unconditional open would
          // leave a tab that never prints, has no dead-session overlay, and
          // can only be closed.
          () => useDomainStore.getState().openTab(-t.id),
          (err) => notifyError('Failed to resume terminal', err),
        )
        .finally(() => resuming.delete(t.id));
    }
  }, [selectedSessionId]);
}
