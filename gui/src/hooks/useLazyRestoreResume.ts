import { useEffect } from 'react';
import { useUiStore } from '../stores/ui';
import { resumeDormantSession } from '../lib/resumeDormantSession';

/**
 * Resume a restored-but-dormant session the first time its tab is focused.
 *
 * Startup restore reopens every tab from shutdown but only spawns PTYs for
 * still-live sessions; the rest come back DORMANT (tracked in
 * `pendingRestoreResume`) until this hook spawns their process on focus —
 * browser-tab-restore model. Cheap: resuming an AI CLI just reopens its TUI
 * at the saved conversation, no tokens spent, so paying it for the focused
 * tab at launch too is fine.
 */
export function useLazyRestoreResume(): void {
  const activeTabId = useUiStore((s) => s.activeTabId);
  const pendingRestoreResume = useUiStore((s) => s.pendingRestoreResume);
  const restoreResumeFailures = useUiStore((s) => s.restoreResumeFailures);
  const reapedSessions = useUiStore((s) => s.reapedSessions);

  useEffect(() => {
    // Terminal tabs (negative ids) are never dormant.
    if (activeTabId === null || activeTabId <= 0) return;
    if (!pendingRestoreResume.includes(activeTabId)) return;
    // Failed attempts aren't retried on focus — the pane shows an explicit
    // Retry instead, so tab-switching can't loop against e.g. a missing binary.
    if (restoreResumeFailures[activeTabId] !== undefined) return;
    // `pendingRestoreResume` is a dep and reap pushes into it, so without this
    // guard reaping the focused tab would re-run this effect and immediately
    // respawn the process it just ended, before the user reads the panel
    // (which carries an explicit Resume).
    if (reapedSessions[activeTabId] !== undefined) return;
    void resumeDormantSession(activeTabId);
  }, [activeTabId, pendingRestoreResume, restoreResumeFailures, reapedSessions]);
}
