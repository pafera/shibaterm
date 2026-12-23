import { useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import { useSpawnShell } from './useSpawnShell';
import { useCloseTab } from './useCloseTab';
import { ResumeOutcome, Session, SupportingTerminal } from '../types';
import { notifyError } from '../lib/notifications';
import { logRejection } from '../lib/diagnosticLog';
import { spawnPtyForTab } from '../lib/ptySpawn';
import { notifyIfConversationLost } from '../lib/lostConversation';

// Module-level, like `resumeDormantSession`'s guard: a double-clicked resume
// button runs `resumeSession` twice for the same row before the first
// `await` yields, and a duplicate would double-open terminal tabs.
const resumeInFlight = new Set<number>();

// Epoch ms; the DB mixes naive-UTC and RFC3339 strings, so no string compare.
function lastActivity(s: Session): number {
  const t = (v: string | null) =>
    v ? Date.parse(v.includes('T') ? v : `${v.replace(' ', 'T')}Z`) : NaN;
  return Math.max(t(s.started_at) || 0, t(s.ended_at) || 0);
}

/**
 * The Sidebar's row actions: resume, spawn, and favourite bookkeeping.
 *
 * Separated from the derivations (`useSidebarData`) and the markup because
 * these are the only parts with failure modes, and `openFavorite` composes two of the others.
 */
export function useSidebarActions() {
  const { upsertSession, openTab, setSupportingTerminals, addFavoriteId, removeFavoriteId } =
    useDomainStore(
      useShallow((s) => ({
        upsertSession: s.upsertSession,
        openTab: s.openTab,
        setSupportingTerminals: s.setSupportingTerminals,
        addFavoriteId: s.addFavoriteId,
        removeFavoriteId: s.removeFavoriteId,
      })),
    );
  const { setSelection, setActiveTab } = useUiStore(
    useShallow((s) => ({ setSelection: s.setSelection, setActiveTab: s.setActiveTab })),
  );
  const spawnShell = useSpawnShell();
  const closeTab = useCloseTab();

  const resumeSession = useCallback(
    async (session: Session) => {
      if (resumeInFlight.has(session.id)) return;
      resumeInFlight.add(session.id);
      try {
        const wasAlreadyRunning = session.status === 'active' || session.status === 'waiting';
        if (!wasAlreadyRunning) {
          try {
            const outcome = await spawnPtyForTab(session.id, () =>
              invoke<ResumeOutcome>('resume_session', { sessionId: session.id }),
            );
            notifyIfConversationLost(outcome, session.tool);
          } catch (err) {
            // Surface backend failures (e.g. AI CLI not found on PATH) instead of
            // silently aborting the click handler with an unhandled rejection.
            notifyError('Failed to resume session', err);
            return;
          }
          upsertSession({ ...session, status: 'active' });
        }

        // Always pull supporting terminals from the DB, not the in-memory
        // store: the store can lag behind (`closeSessionImpl` filters terminals
        // out while leaving DB rows intact), and reading from it would silently
        // drop the missing terminals from the restored tab set.
        const terminals = await invoke<SupportingTerminal[]>('list_supporting_terminals', {
          sessionId: session.id,
        });
        {
          const store = useDomainStore.getState();
          setSupportingTerminals([
            ...store.supportingTerminals.filter((t) => t.session_id !== session.id),
            ...terminals,
          ]);
        }

        // Always open the session's own tab: `TerminalTab` repaints from the
        // backend's screen capture on attach, so the tab has content even for
        // an already-running session sitting idle at its prompt.
        openTab(session.id);
        setSelection({ kind: 'session', id: session.id });

        for (const t of terminals) {
          try {
            await spawnPtyForTab(-t.id, () =>
              invoke('resume_supporting_terminal', {
                terminalId: t.id,
                sessionId: session.id,
              }),
            );
          } catch (err) {
            // Opening the tab anyway would leave a blank pane with no process
            // behind it. The parent session is live, so the dead-session overlay
            // never appears to explain it and the only way out is closing the tab.
            notifyError('Failed to resume terminal', err);
            continue;
          }
          openTab(-t.id);
        }
        // Land focus on the resumed session's own tab, not whatever the openTab
        // loop above activated last (the last supporting terminal, for a
        // multi-terminal session) — surprising when the user clicked the parent row.
        //
        // Scoped to this session, not its project: a project can have several
        // sessions in the strip, and focusing the wrong dormant one makes
        // `useLazyRestoreResume` spawn it — one click, two live tool processes.
        setActiveTab(session.id);
      } finally {
        resumeInFlight.delete(session.id);
      }
    },
    [openTab, setSelection, upsertSession, setSupportingTerminals, setActiveTab],
  );

  const resumeTerminal = useCallback(
    async (terminal: SupportingTerminal) => {
      const session = indexById(useDomainStore.getState().sessions).get(terminal.session_id);
      if (!session) return;
      if (session.status !== 'active' && session.status !== 'waiting') {
        try {
          const outcome = await spawnPtyForTab(session.id, () =>
            invoke<ResumeOutcome>('resume_session', { sessionId: session.id }),
          );
          notifyIfConversationLost(outcome, session.tool);
        } catch (err) {
          notifyError('Failed to resume session', err);
          return;
        }
        upsertSession({ ...session, status: 'active' });
      }
      try {
        await spawnPtyForTab(-terminal.id, () =>
          invoke('resume_supporting_terminal', {
            terminalId: terminal.id,
            sessionId: terminal.session_id,
          }),
        );
      } catch (err) {
        // Same reason the session-resume path above returns rather than
        // continuing: a tab with no process behind it is a dead end.
        notifyError('Failed to resume terminal', err);
        return;
      }
      openTab(-terminal.id);
      // The terminal, not its parent session — a shell row must not open the
      // AI session's detail panel (transcript, git, prompt queue), none of which describe a shell.
      setSelection({ kind: 'terminal', id: terminal.id });
    },
    [upsertSession, openTab, setSelection],
  );

  const spawnProjectShell = useCallback(
    async (projectId: number) => {
      const candidate = useDomainStore
        .getState()
        .sessions.filter(
          (s) => s.project_id === projectId && (s.status === 'active' || s.status === 'waiting'),
        )
        .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];

      if (candidate) {
        try {
          await spawnShell(candidate.id);
        } catch (err) {
          notifyError('Failed to open shell', err);
          return;
        }
        setSelection({ kind: 'session', id: candidate.id });
        return;
      }

      let newSession: Session;
      try {
        newSession = await invoke<Session>('create_manual_session', { projectId });
      } catch (err) {
        notifyError('Failed to create session', err);
        return;
      }
      upsertSession(newSession);
      openTab(newSession.id);
      setSelection({ kind: 'session', id: newSession.id });
      try {
        await spawnShell(newSession.id);
      } catch (err) {
        closeTab(newSession.id).catch(logRejection('close_tab_after_spawn_failure'));
        notifyError('Failed to spawn shell', err);
      }
    },
    [spawnShell, upsertSession, openTab, closeTab, setSelection],
  );

  const openFavorite = useCallback(
    async (projectId: number) => {
      // Import transcripts written since the last scan (e.g. a session run in
      // another terminal) before ranking. A failed scan still opens the best
      // known session.
      await invoke('scan_external_sessions_now').catch(logRejection('scan_external_sessions_now'));
      // Always query the DB for the project's sessions: the in-memory store
      // only carries active/waiting rows, and the favorited AI session is
      // usually ended.
      let fetched: Session[];
      try {
        fetched = await invoke<Session[]>('list_sessions', { projectId });
      } catch (err) {
        notifyError('Failed to load favorite', err);
        return;
      }
      fetched.forEach(upsertSession);

      // Favorites resume the last AI tool session; ad-hoc shells (tool ===
      // "shell", from the `t` shortcut or New Session modal) are skipped —
      // ephemeral project terminals, not the AI work the favorite represents.
      // A live session wins; otherwise the latest activity (`ended_at` tracks
      // the transcript tail), not `started_at`, which a resume leaves frozen.
      const toolSessions = fetched
        .filter((s) => s.tool !== 'shell')
        .sort((a, b) => lastActivity(b) - lastActivity(a));
      const lastSession =
        toolSessions.find((s) => s.status === 'active' || s.status === 'waiting') ??
        toolSessions[0];
      if (lastSession) {
        await resumeSession(lastSession);
      } else {
        await spawnProjectShell(projectId);
      }
    },
    [upsertSession, resumeSession, spawnProjectShell],
  );

  const addFavorite = useCallback(
    async (projectId: number) => {
      try {
        await invoke('add_favorite', { projectId });
        addFavoriteId(projectId);
      } catch (err) {
        notifyError('Failed to add favorite', err);
      }
    },
    [addFavoriteId],
  );

  const removeFavorite = useCallback(
    async (projectId: number) => {
      try {
        await invoke('remove_favorite', { projectId });
        removeFavoriteId(projectId);
      } catch (err) {
        notifyError('Failed to remove favorite', err);
      }
    },
    [removeFavoriteId],
  );

  return {
    resumeSession,
    resumeTerminal,
    spawnProjectShell,
    openFavorite,
    addFavorite,
    removeFavorite,
  };
}
