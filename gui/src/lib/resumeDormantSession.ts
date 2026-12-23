import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from './byId';
import { resumeTerminalTabs } from './resumeTerminalTabs';
import { explainToolSpawnError } from './toolErrors';
import { isShell } from './tool';
import { notifyError } from './notifications';
import { spawnPtyForTab } from './ptySpawn';
import { notifyIfConversationLost } from './lostConversation';
import { ResumeOutcome, SupportingTerminal } from '../types';

// Module-level: the focus effect and a Retry click are separate callers that
// must not both drive the same session — resume_session is idempotent, but a
// duplicate would still double-open terminal tabs.
const inFlight = new Set<number>();

/**
 * Spawn a restored dormant session's process and bring its shell tabs back.
 * Shared by the focus-driven path (`useLazyRestoreResume`) and TerminalTab's
 * Retry button, so both behave identically.
 */
export async function resumeDormantSession(sessionId: number): Promise<void> {
  if (inFlight.has(sessionId)) return;
  inFlight.add(sessionId);
  try {
    // Clear prior failure up front so a retry flips the pane to "Resuming…" immediately.
    useUiStore.getState().clearRestoreResumeFailure(sessionId);
    const tool = indexById(useDomainStore.getState().sessions).get(sessionId)?.tool ?? '';

    try {
      const outcome = await spawnPtyForTab(sessionId, () =>
        invoke<ResumeOutcome>('resume_session', { sessionId }),
      );
      notifyIfConversationLost(outcome, tool);
    } catch (err) {
      // Recorded against the session, not a banner — the failed tab is on
      // screen and can show the reason inline with Retry. Stays in
      // `pendingRestoreResume`; dropping it would vanish the tab at the
      // moment it failed.
      useUiStore.getState().markRestoreResumeFailed(sessionId, explainToolSpawnError(tool, err));
      return;
    }

    // Mirrors `mark_session_resumed`: shells go straight to 'active', AI tools park at
    // 'waiting'. Optimistic write is load-bearing — no backend event announces a resume, so
    // this is the only thing moving the session off 'ended' until the monitor observes it.
    //
    // Also drops this session from `pendingRestoreResume` (owned by
    // `updateSessionStatus`, so it holds for every resume path); from here
    // the tab stays visible on the liveness check alone.
    useDomainStore.getState().updateSessionStatus(sessionId, isShell(tool) ? 'active' : 'waiting');

    // Restore shell tabs too. Read from the DB, not the store — the store
    // can lag (see Sidebar's handleResumeSession) and a stale subset would
    // drop terminals.
    try {
      const terminals = await invoke<SupportingTerminal[]>('list_supporting_terminals', {
        sessionId,
      });
      const store = useDomainStore.getState();
      store.setSupportingTerminals([
        ...store.supportingTerminals.filter((t) => t.session_id !== sessionId),
        ...terminals,
      ]);
      await resumeTerminalTabs(sessionId, terminals);
    } catch (err) {
      // Partial failure — session is live, only shell tabs are missing;
      // banner is right since the in-pane panel is already gone.
      notifyError('Failed to restore terminals', err);
    }
  } finally {
    inFlight.delete(sessionId);
  }
}
