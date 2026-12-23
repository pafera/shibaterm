import { useCallback, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { Session } from '../types';
import { indexById } from '../lib/byId';
import { deriveSelectedProjectId, sessionIdForTab } from '../lib/selection';
import { notifyError } from '../lib/notifications';
import { explainToolSpawnError } from '../lib/toolErrors';
import { useSpawnShell } from './useSpawnShell';

const isLive = (s: Session) => s.status === 'active' || s.status === 'waiting';

/**
 * The Cmd/Ctrl+T quick action: open a shell tab immediately, skipping the New
 * Session picker (the "+" buttons still open the full modal).
 *
 * When a project already has a live session, the shell becomes a
 * **supporting terminal** of it via `spawn_shell` — nests under the session
 * instead of `start_new_session` minting a second project row — and inherits
 * the parent's cwd for free.
 *
 * Parent is the focused tab's session if live, else any live session in the
 * selected project. Only with **no** live session to attach to does this
 * bootstrap a new shell session (a supporting terminal needs a parent), which
 * then becomes the project's first row for subsequent Cmd+T presses.
 *
 * The returned callback is stable so the global keydown listener registers
 * once.
 */
export function useStartShellTab(onNewSession: (session: Session) => Promise<void>): () => void {
  const spawnShell = useSpawnShell();

  const onNewSessionRef = useRef(onNewSession);
  onNewSessionRef.current = onNewSession;

  return useCallback(() => {
    void (async () => {
      const domain = useDomainStore.getState();
      const ui = useUiStore.getState();

      const focusedSessionId =
        ui.activeTabId === null
          ? null
          : sessionIdForTab(ui.activeTabId, domain.supportingTerminals);

      const projectId = deriveSelectedProjectId(
        ui.selection,
        domain.sessions,
        domain.supportingTerminals,
      );
      const target =
        domain.sessions.find((s) => s.id === focusedSessionId && isLive(s)) ??
        (projectId != null
          ? domain.sessions.find((s) => s.project_id === projectId && isLive(s))
          : undefined);

      if (target) {
        try {
          await spawnShell(target.id);
          // Select the parent so `selectedProjectId` pins to its project and
          // the new terminal tab is visible regardless of the prior selection.
          ui.setSelection({ kind: 'session', id: target.id });
        } catch (e) {
          notifyError('Failed to start shell', explainToolSpawnError('shell', e));
        }
        return;
      }

      // No live session to attach to — bootstrap a fresh shell session in the
      // selected project's directory, falling back to home.
      let dir = projectId != null ? (indexById(domain.projects).get(projectId)?.path ?? '') : '';
      if (!dir) {
        try {
          dir = await homeDir();
        } catch {
          dir = '';
        }
      }
      try {
        const session = await invoke<Session>('start_new_session', { path: dir, tool: 'shell' });
        await onNewSessionRef.current(session);
      } catch (e) {
        notifyError('Failed to start shell', explainToolSpawnError('shell', e));
      }
    })();
  }, [spawnShell]);
}
