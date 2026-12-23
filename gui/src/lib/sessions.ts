import { invoke } from '@tauri-apps/api/core';
import { ResumeOutcome, Session, Selection, SupportingTerminal } from '../types';
import { isLiveSessionStatus } from './selection';
import { useDomainStore } from '../stores/domain';
import { notifyError } from './notifications';
import { spawnPtyForTab } from './ptySpawn';
import { notifyIfConversationLost } from './lostConversation';

export interface ResumeSessionActions {
  openTab: (tabId: number) => void;
  setSelection: (selection: Selection) => void;
  upsertSession: (session: Session) => void;
  setSupportingTerminals: (terminals: SupportingTerminal[]) => void;
}

/**
 * Resume a session (if not already running), reseed the store's supporting
 * terminals from the DB, then bring the session into focus. App.tsx's
 * useEffect([selectedSessionId]) then re-opens each terminal tab.
 *
 * DB re-fetch is load-bearing: `closeSessionImpl` filters terminals out of the in-memory store
 * on close while DB rows persist, so the store is a strict subset of the DB for a
 * closed-then-resumed session.
 *
 * Errors are caught and surfaced via `notifyError` here, not propagated —
 * every caller (DetailPanel, Recent Projects, command palette) invokes this
 * fire-and-forget, so catching centrally gives all of them feedback.
 *
 * `autoAcceptOverride` scopes auto-accept to this launch, leaving the project's durable
 * setting untouched; omit to inherit it.
 */
export async function resumeSessionAndSelect(
  session: Session,
  actions: ResumeSessionActions,
  autoAcceptOverride?: boolean,
): Promise<void> {
  try {
    if (!isLiveSessionStatus(session.status)) {
      const outcome = await spawnPtyForTab(session.id, () =>
        invoke<ResumeOutcome>('resume_session', {
          sessionId: session.id,
          autoAcceptOverride: autoAcceptOverride ?? null,
        }),
      );
      notifyIfConversationLost(outcome, session.tool);
      // Mirrors what the backend just recorded so the tab badge appears
      // immediately. Inherited (undefined) override can't resolve here —
      // the next session refresh corrects it.
      actions.upsertSession({
        ...session,
        status: 'active',
        auto_accept: autoAcceptOverride ?? session.auto_accept,
      });
    }
    const terminals = await invoke<SupportingTerminal[]>('list_supporting_terminals', {
      sessionId: session.id,
    });
    if (terminals.length > 0) {
      const store = useDomainStore.getState();
      actions.setSupportingTerminals([
        ...store.supportingTerminals.filter((t) => t.session_id !== session.id),
        ...terminals,
      ]);
    }
    actions.openTab(session.id);
    actions.setSelection({ kind: 'session', id: session.id });
  } catch (err) {
    notifyError('Failed to resume session', err);
  }
}
