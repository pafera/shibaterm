import { Selection, Session, SupportingTerminal, TabId } from '../types';
import { indexById } from './byId';

export function isLiveSessionStatus(status: Session['status']): boolean {
  return status === 'active' || status === 'waiting';
}

function getSessionForTab(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
): Session | null {
  if (tabId > 0) {
    return indexById(sessions).get(tabId) ?? null;
  }

  const terminal = indexById(supportingTerminals).get(-tabId);
  if (!terminal) return null;
  return indexById(sessions).get(terminal.session_id) ?? null;
}

/**
 * The session a tab belongs to: a positive tab id **is** the session id, a
 * negative one is `-terminal.id` and resolves through its parent. Does not
 * check the session exists — a tab whose session is gone is being torn down.
 */
export function sessionIdForTab(
  tabId: TabId,
  supportingTerminals: SupportingTerminal[],
): number | null {
  if (tabId > 0) return tabId;
  return indexById(supportingTerminals).get(-tabId)?.session_id ?? null;
}

export function getProjectForTab(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
): number | null {
  return getSessionForTab(tabId, sessions, supportingTerminals)?.project_id ?? null;
}

export function isTabVisibleWithoutSelection(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
  restoredSessionIds: Set<number>,
): boolean {
  if (tabId < 0) {
    return indexById(supportingTerminals).has(-tabId);
  }

  const session = getSessionForTab(tabId, sessions, supportingTerminals);
  return (
    session !== null && (isLiveSessionStatus(session.status) || restoredSessionIds.has(session.id))
  );
}

export function deriveSelectedProjectId(
  selection: Selection,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
): number | null {
  if (selection.kind === 'project') return selection.id;
  if (selection.kind === 'session') {
    return indexById(sessions).get(selection.id)?.project_id ?? null;
  }
  if (selection.kind === 'terminal') {
    const t = indexById(supportingTerminals).get(selection.id);
    if (!t) return null;
    return indexById(sessions).get(t.session_id)?.project_id ?? null;
  }
  return null;
}

export function computeVisibleTabs(
  activeTabs: TabId[],
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
  selectedProjectId: number | null,
  restoredSessionIds: Set<number>,
): TabId[] {
  const live = activeTabs.filter((tabId) =>
    isTabVisibleWithoutSelection(tabId, sessions, supportingTerminals, restoredSessionIds),
  );
  if (selectedProjectId === null) return live;
  return live.filter(
    (tabId) => getProjectForTab(tabId, sessions, supportingTerminals) === selectedProjectId,
  );
}

export function deriveSelectionAfterSessionExit(
  sessionId: number,
  activeTabs: TabId[],
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
): Selection {
  const remainingTabs = activeTabs.filter((tabId) => tabId !== sessionId);

  for (let i = remainingTabs.length - 1; i >= 0; i -= 1) {
    const tabId = remainingTabs[i];
    const projectId = getProjectForTab(tabId, sessions, supportingTerminals);
    if (projectId === null) continue;
    if (tabId < 0) {
      return { kind: 'project', id: projectId };
    }

    const session = indexById(sessions).get(tabId);
    if (session !== undefined && isLiveSessionStatus(session.status)) {
      return { kind: 'project', id: projectId };
    }
  }

  const fallbackSession = sessions
    .filter((session) => session.id !== sessionId && isLiveSessionStatus(session.status))
    .sort((a, b) => b.started_at.localeCompare(a.started_at))[0];

  return fallbackSession ? { kind: 'project', id: fallbackSession.project_id } : { kind: 'none' };
}
