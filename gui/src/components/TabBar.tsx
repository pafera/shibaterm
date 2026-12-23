import { lazy, Suspense, useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import { TabId } from '../types';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { useCloseTab } from '../hooks/useCloseTab';
import { indexById } from '../lib/byId';
import { isInterestingProcess } from '../lib/processes';
import { sessionLabel } from '../lib/tool';
import { sessionAccessibleName, unresolvedTabAccessibleName } from '../lib/sessionLabel';
import { autoAcceptGrant } from '../lib/autoAccept';
import styles from './TabBar.module.css';
import { displayStatus } from '../lib/sessionStatus';

// `@dnd-kit` (~51 KB) is the drag-and-drop half only — split out of the
// launch parse since reordering isn't a first-paint interaction. See
// `TabBarDnd.tsx` and `scripts/check-bundle-size.mjs`.
const TabBarDnd = lazy(() => import('./TabBarDnd'));

interface TabBarProps {
  tabs: TabId[];
  /**
   * Tabs currently on screen as split panes. The focused one is already marked
   * by `activeTabId`; the rest need their own cue, or a user looking at two
   * terminals sees only one of them claimed by the strip.
   */
  paneTabIds?: TabId[];
}

export default function TabBar({ tabs, paneTabIds = [] }: TabBarProps) {
  const { projects, sessions, supportingTerminals, terminalActiveProcesses, reorderTabs } =
    useDomainStore(
      useShallow((s) => ({
        projects: s.projects,
        sessions: s.sessions,
        supportingTerminals: s.supportingTerminals,
        terminalActiveProcesses: s.terminalActiveProcesses,
        reorderTabs: s.reorderTabs,
      })),
    );
  const { activeTabId, setActiveTab, pendingRestoreResume } = useUiStore(
    useShallow((s) => ({
      activeTabId: s.activeTabId,
      setActiveTab: s.setActiveTab,
      pendingRestoreResume: s.pendingRestoreResume,
    })),
  );
  const closeTab = useCloseTab();

  // Every label helper below runs once per tab; scanning to resolve ids would
  // make a repaint O(tabs × sessions), and the monitor tick repaints the whole
  // strip every couple seconds. See `lib/byId`.
  const projectsById = indexById(projects);
  const sessionsById = indexById(sessions);
  const terminalsById = indexById(supportingTerminals);

  // dnd-kit sensors, the drag-end handler and the sortable tab itself live in
  // `TabBarDnd.tsx`, loaded lazily below. `reorderTabs` there gets only the
  // visible subsequence (`tabs`, filtered when a project is selected) and
  // merges it back into the full `activeTabs` itself, so a filtered drag
  // can't close every other project's tabs — that write is watched by
  // `useTabOrderPersistence`, which gates on `isMainWindow()` so a secondary
  // window's drag can't clobber the global order the main window is showing.

  // Plain-text label for aria-label: labelFor returns a ReactNode, unsuitable
  // for aria-label, so this mirrors its fallback chain in string form.
  // Restored sessions not yet spawned — tabs on screen holding no process,
  // reading as "not running — click to resume" rather than ended.
  //
  // A `Set`: membership is asked twice per tab on every repaint, and the
  // monitor's writes repaint the strip several times a second — a linear
  // scan made that O(tabs × dormant).
  const dormantTabs = useMemo(() => new Set(pendingRestoreResume), [pendingRestoreResume]);
  const isDormant = (tabId: TabId): boolean => tabId > 0 && dormantTabs.has(tabId);

  const ariaLabelFor = (tabId: TabId): string => {
    // A tab can be on screen without holding the keyboard, which
    // `aria-selected` alone can't express — say so explicitly.
    const inSplit = paneTabIds.length > 1 && paneTabIds.includes(tabId) ? ', shown in split' : '';
    if (tabId > 0) {
      const session = sessionsById.get(tabId);
      if (!session) return unresolvedTabAccessibleName(tabId);
      // "Unknown project", not the visible label's tool-name degrade: dropping
      // the project would make every Claude Code tab announce identically.
      const project = projectsById.get(session.project_id)?.name ?? 'Unknown project';
      // Dormant tabs take no split suffix: not in the pane layout, so nothing
      // to be shown beside.
      if (isDormant(tabId)) return sessionAccessibleName(session, project, { dormant: true });
      return `${sessionAccessibleName(session, project)}${inSplit}`;
    }
    const term = terminalsById.get(-tabId);
    return `${term?.label ?? unresolvedTabAccessibleName(tabId)}${inSplit}`;
  };

  const labelFor = (tabId: number) => {
    if (tabId > 0) {
      const session = sessionsById.get(tabId);
      if (!session) return `Session ${tabId}`;
      const shown = displayStatus(session);
      const dot =
        shown === 'active' ? '●' : shown === 'approval' ? '▲' : shown === 'waiting' ? '◉' : '○';
      // Dormant keeps the neutral ○ but says so on hover — otherwise it's
      // indistinguishable from a genuinely finished session.
      // A session spawned with its tool's approval-skipping flag keeps running
      // that way regardless of the current project setting; nothing else on
      // screen shows it, so the glyph persists for the tab's life and names
      // the flag on hover.
      const grant = session.auto_accept ? autoAcceptGrant(session.tool) : null;
      // One tooltip for the whole label: text is ellipsised, so hover must
      // reveal it, and a nested title would shadow the more useful dormant
      // hint.
      const text = sessionLabel(projectsById.get(session.project_id)?.name, session.tool);
      return (
        <span title={isDormant(tabId) ? `${text} — not running, click to resume` : text}>
          <span className={styles.statusDot} data-status={shown}>
            {dot}
          </span>{' '}
          <span className={styles.sessionTitle}>{text}</span>
          {session.auto_accept && (
            <span
              title={
                grant
                  ? `Running with tool approvals disabled (${grant.text})`
                  : 'Running with tool approvals disabled'
              }
              className={styles.autoAcceptWarning}
            >
              ⚠
            </span>
          )}
          <QueueBadge sessionId={tabId} />
        </span>
      );
    } else {
      // Mirrors the sidebar's Active Sessions row: the terminal's full OSC
      // title, truncated via CSS ellipsis with native `title=` on hover.
      const terminalId = -tabId;
      const term = terminalsById.get(terminalId);
      const label = term?.label ?? `terminal ${terminalId}`;
      // Filled dot when a non-shell command is running, so busy background
      // tabs (build, test runner, vim) are visible at a glance vs. idle at a
      // prompt. Foreground process name comes from the backend's
      // pane_tracker (`terminal_active_process_updated` every 2s).
      const proc = terminalActiveProcesses[terminalId] ?? null;
      const showDot = isInterestingProcess(proc);
      return (
        <span className={styles.terminalLabel}>
          {showDot && <span title={proc!} className={styles.activityDot} />}
          <span title={label} className={styles.terminalTitle}>{`› ${label}`}</span>
        </span>
      );
    }
  };

  if (tabs.length === 0) return null;

  return (
    <Suspense fallback={null}>
      <TabBarDnd
        tabs={tabs}
        activeTabId={activeTabId}
        paneTabIds={paneTabIds}
        onActivate={setActiveTab}
        onClose={closeTab}
        onReorder={reorderTabs}
        labelFor={labelFor}
        ariaLabelFor={ariaLabelFor}
      />
    </Suspense>
  );
}

/**
 * How many prompts are waiting to reach this tab, and whether the last
 * delivery failed.
 *
 * A leaf component reading the store itself, not a value computed in
 * `labelFor`: the queue changes on every send, and a badge folded into the
 * label would repaint the whole strip for one number.
 */
function QueueBadge({ sessionId }: { sessionId: number }) {
  const { queued, failures } = useUiStore(
    useShallow((s) => ({
      queued: s.promptQueues[sessionId]?.length ?? 0,
      failures: s.promptDeliveryFailures[sessionId] ?? 0,
    })),
  );
  if (queued === 0) return null;
  const noun = queued === 1 ? 'prompt' : 'prompts';
  return (
    <span
      className={styles.queueBadge}
      data-failed={failures > 0 || undefined}
      title={
        failures > 0
          ? `${queued} ${noun} queued — the last delivery failed ${failures === 1 ? 'once' : `${failures} times`}`
          : `${queued} ${noun} queued`
      }
      aria-label={`${queued} prompts queued`}
    >
      ⏵{queued}
    </span>
  );
}
