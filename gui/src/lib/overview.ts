// Pure, side-effect-free helpers for the Overview (tab Mission Control) view.
// Kept separate from the component so the grid math and tab-description
// resolution can be unit-tested in isolation. Nothing here touches React, the
// store, or Tauri.

import type { Session, SessionStatus, SupportingTerminal, Project, TabId } from '../types';
import { displayStatus } from './sessionStatus';
import { indexById } from './byId';

/**
 * Column count for laying out `count` overview blocks as an even-ish grid
 * (Mac Mission Control style): `ceil(sqrt(N))` columns keeps rows and columns
 * balanced rather than a single long strip.
 *
 *   1 -> 1   2 -> 2   3 -> 2   4 -> 2   5 -> 3   9 -> 3   10 -> 4
 *
 * Returns at least 1 so callers can always `repeat(cols, 1fr)` safely.
 */
export function overviewGridColumns(count: number): number {
  if (count <= 1) return 1;
  return Math.ceil(Math.sqrt(count));
}

/**
 * Resolved, render-ready description of a single open tab, independent of the
 * xterm snapshot. A tab id is positive for an AI/tool session, negative for a
 * supporting terminal (`-terminal_id`), mirroring `TabId`.
 *
 * `status` is the owning session's status (a terminal follows its parent), or
 * null when the backing record can't be resolved yet.
 */
export interface TabDescriptor {
  tabId: TabId;
  projectName: string;
  // Tool short-id for a session tab; null for a terminal tab (use `label`).
  tool: string | null;
  // The supporting terminal's OSC title for a terminal tab; null for a session.
  label: string | null;
  isTerminal: boolean;
  status: SessionStatus | null;
}

/**
 * Resolve a tab id to its display metadata by walking tab -> session/terminal
 * -> project. Pure, so testable without a live store. Unknown ids degrade to
 * a "Session N" / "terminal N" placeholder rather than throwing.
 */
export function describeTab(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
  projects: Project[],
): TabDescriptor {
  const projectName = (projectId: number): string =>
    indexById(projects).get(projectId)?.name ?? 'Unknown';

  if (tabId > 0) {
    const session = indexById(sessions).get(tabId);
    return {
      tabId,
      projectName: session ? projectName(session.project_id) : 'Unknown',
      tool: session?.tool ?? null,
      label: null,
      isTerminal: false,
      status: session ? displayStatus(session) : null,
    };
  }

  const terminalId = -tabId;
  const terminal = indexById(supportingTerminals).get(terminalId);
  const session = terminal ? indexById(sessions).get(terminal.session_id) : undefined;
  return {
    tabId,
    projectName: session ? projectName(session.project_id) : 'Unknown',
    tool: null,
    label: terminal?.label || `terminal ${terminalId}`,
    isTerminal: true,
    status: session ? displayStatus(session) : null,
  };
}
