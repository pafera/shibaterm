import type { Session } from '../types';

/**
 * The spoken name of a session, shared by the tab strip
 * (`TabBar.ariaLabelFor`) and the terminal pane (`TerminalTab`) so they never
 * drift into describing the same session differently.
 *
 * Callers append their own positional suffixes (", shown in split") rather
 * than passing them in — that's a fact about the surface, not the session.
 */
export function sessionAccessibleName(
  session: Pick<Session, 'tool' | 'auto_accept' | 'status'>,
  projectName: string,
  options: { dormant?: boolean } = {},
): string {
  // Ahead of status — most consequential fact, shouldn't require reaching
  // the label's end to learn approvals are disabled.
  const autoAccept = session.auto_accept ? ', tool approvals disabled' : '';
  // Restored-but-unspawned session holds no process — "not running" rather
  // than stored status, which would read as an ended session with a tab.
  const state = options.dormant ? 'not running, activate to resume' : session.status;
  return `${projectName}, ${session.tool} session${autoAccept}, ${state}`;
}

/**
 * Spoken name for a session whose row hasn't loaded yet. Distinct from a
 * missing label: the pane is on screen and focusable during startup, so it
 * needs *a* name, and the tab id is all that's available.
 */
export function unresolvedTabAccessibleName(tabId: number): string {
  return tabId > 0 ? `Session ${tabId}` : `Terminal ${-tabId}`;
}
