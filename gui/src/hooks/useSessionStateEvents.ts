import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { logDiagnostic } from '../lib/diagnosticLog';
import { formatError } from '../lib/errors';
import type { SessionActivity } from '../types';
import { useTauriListenerEffect } from './useTauriListenerEffect';
import type {
  SessionStatusEvent,
  SessionReapedEvent,
  SessionTitleEvent,
  SessionTagsEvent,
  SessionProgressEvent,
  SessionActivityEvent,
  SessionContextEvent,
  SessionStuckEvent,
  TerminalActiveProcessEvent,
} from './tauriEventTypes';

/**
 * Per-session and per-terminal state pushed from the monitor loop: status,
 * reap, title, tags, progress, activity, and a supporting terminal's active
 * process. All write straight into the domain store's per-session records.
 */
export function useSessionStateEvents(): void {
  // getState(), not a subscription: immer produces a new root object on every
  // mutation, so a bare useDomainStore()/useUiStore() would re-render this
  // hook on every backend tick. Actions are stable refs invoked only inside
  // the effect's listener callbacks, so getState() always reaches the latest one.
  const {
    updateSessionStatus,
    updateSessionTitle,
    updateSessionTags,
    updateSessionProgress,
    updateSessionActivity,
    setSessionActivity,
    updateSessionContext,
    setSessionStuck,
    hydrateStuck,
    setTerminalActiveProcess,
  } = useDomainStore.getState();

  useTauriListenerEffect((register) => {
    register<SessionStatusEvent>('session_status_changed', (event) => {
      const { session_id, status, pending_approval } = event.payload;
      updateSessionStatus(session_id, status, pending_approval ?? null);
    });

    // Order matters: the tab must be dormant before `ended`, or `TerminalTab`
    // renders the dismissible dead-session overlay instead of the resumable
    // panel. `markSessionReaped` does both dormancy writes; status follows.
    register<SessionReapedEvent>('session_reaped', (event) => {
      const { session_id, idle_mins } = event.payload;
      useUiStore.getState().markSessionReaped(session_id, idle_mins);
      updateSessionStatus(session_id, 'ended');
    });

    register<SessionTitleEvent>('session_title_updated', (event) => {
      const { session_id, title } = event.payload;
      updateSessionTitle(session_id, title);
    });

    register<SessionTagsEvent>('session_tags_updated', (event) => {
      const { session_id, tags } = event.payload;
      updateSessionTags(session_id, tags);
    });

    register<SessionProgressEvent>('session_progress_updated', (event) => {
      const { session_id, progress } = event.payload;
      updateSessionProgress(session_id, progress);
    });

    register<SessionActivityEvent>('session_activity_changed', (event) => {
      const { session_id, activity } = event.payload;
      updateSessionActivity(session_id, activity);
    });

    register<SessionContextEvent>('session_context_changed', (event) => {
      const { session_id, ...context } = event.payload;
      updateSessionContext(session_id, context);
    });

    // Hydrates from the monitor's map, since the event above only fires on
    // *change* — a window opened mid-command would show nothing until it
    // finished otherwise. Failure just costs the activity column its head
    // start (change events fill it in as sessions move), so this logs rather
    // than banners.
    invoke<Record<number, SessionActivity>>('list_session_activity')
      .then(setSessionActivity)
      .catch((err) => logDiagnostic('list_session_activity_failed', { detail: formatError(err) }));

    register<SessionStuckEvent>('session_stuck_changed', (event) => {
      const { session_id, since_ms } = event.payload;
      setSessionStuck(session_id, since_ms);
    });

    // Same hydration reason as the activity read above.
    invoke<Record<number, number>>('list_stuck_sessions')
      .then(hydrateStuck)
      .catch((err) => logDiagnostic('list_stuck_sessions_failed', { detail: formatError(err) }));

    register<TerminalActiveProcessEvent>('terminal_active_process_updated', (event) => {
      const { terminal_id, process } = event.payload;
      setTerminalActiveProcess(terminal_id, process);
    });
  });
}
