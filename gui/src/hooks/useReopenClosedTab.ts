import { useCallback } from 'react';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { useSidebarActions } from './useSidebarActions';

/**
 * Reopen the most recently closed session tab.
 *
 * A live session just gets its tab back. An ended or crashed one goes through
 * `resumeSession`, which spawns, opens and focuses — the same path the sidebar
 * takes, so a reopened tab behaves like any other rather than arriving blank.
 *
 * The id is popped before anything can fail: a reopen that throws must not
 * leave the same tab at the head of the stack for the next chord press to
 * retry forever.
 */
export function useReopenClosedTab(): () => Promise<void> {
  const { resumeSession } = useSidebarActions();

  return useCallback(async () => {
    const tabId = useUiStore.getState().popRecentlyClosed();
    if (tabId === undefined) return;

    const domain = useDomainStore.getState();
    const session = domain.sessions.find((s) => s.id === tabId);
    // Deleted while it sat on the stack: nothing to reopen, and putting the id
    // back would only queue the same dead end.
    if (!session) return;

    if (session.status === 'active' || session.status === 'waiting') {
      domain.openTab(tabId);
      return;
    }
    await resumeSession(session);
  }, [resumeSession]);
}
