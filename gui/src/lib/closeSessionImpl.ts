import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { TabId } from '../types';
import { indexById } from './byId';
import { closeNeedsConfirmation, confirmCloseSession } from './confirmCloseSession';
import { notifyError } from './notifications';
import { sessionLabel } from './tool';
import { busyTerminalJobs, jobsLabel } from './terminalJobs';

/**
 * Shared implementation for closing a session: invokes the backend, then
 * applies the store mutations to keep the UI consistent. Used by both
 * useCloseTab and useCloseSession.
 *
 * A still-running session is confirmed first — the one gate, so ⌘W, the
 * sidebar ×, and the palette item all get it for free. Resolves without
 * closing if the user declines. See `lib/confirmCloseSession.ts`.
 */
export async function closeSessionImpl(sessionId: number): Promise<void> {
  if (!(await confirmClosing([sessionId]))) return;
  await closeConfirmedSession(sessionId);
}

/**
 * Close several sessions on one confirmation.
 *
 * Serial, not `Promise.all`: each close re-reads the store to pick the next
 * focused tab, and N concurrent closes would each compute that against a
 * snapshot the others were already invalidating. A dozen sessions is a dozen
 * fast IPC calls, not a reason to race them.
 *
 * A failure on one is reported and the rest still close — the alternative
 * leaves an arbitrary prefix closed with no notice, which is the same
 * half-done state without the explanation.
 */
export async function closeSessionsImpl(sessionIds: readonly number[]): Promise<void> {
  if (sessionIds.length === 0) return;
  if (!(await confirmClosing(sessionIds))) return;
  for (const id of sessionIds) {
    await closeConfirmedSession(id);
  }
}

/**
 * Ask, once, about whichever of these sessions is still running, and about
 * any command running in their shell tabs, which the close also kills.
 *
 * Returns `true` without a dialog when none are: the friction tracks blast
 * radius, so closing twelve ended sessions is still free.
 */
async function confirmClosing(sessionIds: readonly number[]): Promise<boolean> {
  const { sessions, projects, supportingTerminals } = useDomainStore.getState();
  const sessionsById = indexById(sessions);
  const live = sessionIds.filter((id) => closeNeedsConfirmation(sessionsById.get(id)?.status));
  const jobs = await busyTerminalJobs(
    supportingTerminals.filter((t) => sessionIds.includes(t.session_id)).map((t) => t.id),
  );
  if (live.length === 0 && jobs.length === 0) return true;
  let label: string;
  if (live.length === 1) {
    const session = sessionsById.get(live[0]);
    const project = session && indexById(projects).get(session.project_id);
    label = session ? sessionLabel(project?.name, session.tool) : `Session ${live[0]}`;
  } else {
    // Counted, not listed: twelve labels in the dialog is a wall of text, and
    // the decision is about the count, not about which twelve.
    label = `${live.length} running sessions`;
  }
  if (jobs.length > 0)
    label = live.length > 0 ? `${label} with ${jobsLabel(jobs)}` : jobsLabel(jobs);
  return confirmCloseSession(live, label, live.length > 0 ? 'session' : 'terminal');
}

/**
 * Close one session whose confirmation has already been answered.
 *
 * Store state is read here, after the dialog: it can stay open a while, and a
 * monitor tick or another window may change the tab set meanwhile.
 */
async function closeConfirmedSession(sessionId: number): Promise<void> {
  const state = useDomainStore.getState();
  const { activeTabs, sessions, supportingTerminals } = state;

  const sessionTerminals = supportingTerminals.filter((t) => t.session_id === sessionId);
  const sessionTerminalTabIds = sessionTerminals.map((t) => -t.id as TabId);

  // Find the most-recently-opened live tab to focus after this session closes.
  const remainingTabs = activeTabs.filter(
    (id) => id !== sessionId && !sessionTerminalTabIds.includes(id),
  );
  let nextTabId: TabId | null = null;
  const sessionsById = indexById(sessions);
  for (let i = remainingTabs.length - 1; i >= 0; i--) {
    const id = remainingTabs[i];
    if (id > 0) {
      const s = sessionsById.get(id);
      if (s && (s.status === 'active' || s.status === 'waiting')) {
        nextTabId = id;
        break;
      }
    }
  }

  // Returns, not rethrows — callers float this promise, so a throw is just
  // an unhandled rejection. Bails before retiring a session the backend still holds.
  try {
    await invoke('close_session', { sessionId });
  } catch (err) {
    notifyError('Failed to close session', err);
    return;
  }

  // Re-read state after the await in case concurrent mutations occurred.
  const store = useDomainStore.getState();
  store.removeSessionTabs(sessionId, sessionTerminalTabIds, nextTabId);
  store.updateSessionStatus(sessionId, 'ended');
  store.setSupportingTerminals(store.supportingTerminals.filter((t) => t.session_id !== sessionId));
}
