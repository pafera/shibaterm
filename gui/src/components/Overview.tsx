import { useEffect, useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { TabId } from '../types';
import { indexById } from '../lib/byId';
import { toolDisplayName } from '../lib/tool';
import { overviewGridColumns, describeTab } from '../lib/overview';
import { statusDot, statusLabel } from '../lib/sessionStatus';
import { terminalSnapshotRegistry, terminalFocusRegistry } from '../hooks/useTauriEvents';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import styles from './Overview.module.css';
import { useRovingTabIndex } from '../hooks/useRovingTabIndex';

// How often the live thumbnails re-read the terminal viewports while the
// overlay is open. 1s is frequent enough to feel live without churning the
// grid; the overlay is short-lived so this never runs for long.
const SNAPSHOT_REFRESH_MS = 1000;

// Mac Mission Control-style overview of every open tab (all projects), as a
// grid of live text thumbnails. Click switches tabs; Escape closes and
// returns focus to the tab the user was on.
//
// It is an OVERLAY: never mutates activeTabId/selection on open, so terminals
// underneath stay mounted and untouched. Only a block click switches.
export default function Overview() {
  const { activeTabs, sessions, supportingTerminals, projects, progressBySession } = useDomainStore(
    useShallow((s) => ({
      activeTabs: s.activeTabs,
      sessions: s.sessions,
      supportingTerminals: s.supportingTerminals,
      projects: s.projects,
      progressBySession: s.progressBySession,
    })),
  );
  const { activeTabId, setActiveTab, setSelection, closeOverview } = useUiStore(
    useShallow((s) => ({
      activeTabId: s.activeTabId,
      setActiveTab: s.setActiveTab,
      setSelection: s.setSelection,
      closeOverview: s.closeOverview,
    })),
  );

  const containerRef = useRef<HTMLDivElement>(null);

  // Snapshots taken in the interval and held in state; calling the registry
  // from render body instead meant a full viewport translate on every render,
  // not once per refresh, and made render an impure read of live terminals.
  const [snapshots, setSnapshots] = useState<Map<TabId, string[] | null>>(new Map());
  useEffect(() => {
    const capture = () =>
      setSnapshots(
        new Map(activeTabs.map((id) => [id, terminalSnapshotRegistry.get(id)?.() ?? null])),
      );
    capture();
    const interval = setInterval(capture, SNAPSHOT_REFRESH_MS);
    return () => clearInterval(interval);
  }, [activeTabs]);

  // Steals focus from the still-focused active terminal so keystrokes don't
  // leak into that PTY, and marks terminals inert so Tab can't walk back in.
  useRestoreFocus();
  useFocusTrap(containerRef);

  // Owning session id so a click can pin the sidebar selection before
  // activating the tab.
  const sessionIdForTab = (tabId: TabId): number | null => {
    if (tabId > 0) return tabId;
    return indexById(supportingTerminals).get(-tabId)?.session_id ?? null;
  };

  const handleSelect = (tabId: TabId) => {
    const sessionId = sessionIdForTab(tabId);
    if (sessionId !== null) setSelection({ kind: 'session', id: sessionId });
    setActiveTab(tabId);
    closeOverview();
    // A switch is refocused by TerminalTab's activation effect. Clicking the
    // already-active card changes nothing that effect observes, so the
    // overlay would tear down leaving focus on <body> — hand it back
    // explicitly. The other direction isn't handled here: a not-yet-mounted
    // tab's own effect is the only thing that knows when its terminal exists.
    if (tabId === activeTabId) terminalFocusRegistry.get(tabId)?.();
  };

  // Close on Escape, refocus the tab the user was on explicitly (no switch
  // happened, so its activation effect won't fire).
  const closeAndRestoreFocus = () => {
    closeOverview();
    if (activeTabId !== null) terminalFocusRegistry.get(activeTabId)?.();
  };

  useModalDismiss(closeAndRestoreFocus);

  const columns = useMemo(() => overviewGridColumns(activeTabs.length), [activeTabs.length]);
  const roved = useRovingTabIndex(activeTabs.length, 'grid');

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className={styles.overlay}
      role="dialog"
      aria-label="Tab overview"
      aria-modal="true"
    >
      <div className={styles.header}>
        <span className={styles.title}>Overview</span>
        <span className={styles.subtitle}>
          {activeTabs.length} open {activeTabs.length === 1 ? 'tab' : 'tabs'} · Esc to return
        </span>
      </div>

      {activeTabs.length === 0 ? (
        <div className={styles.empty}>No open tabs</div>
      ) : (
        <div
          className={styles.grid}
          style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}
          role="list"
          aria-label="Open tabs"
        >
          {activeTabs.map((tabId, index) => {
            const d = describeTab(tabId, sessions, supportingTerminals, projects);
            const dot = d.status ? statusDot(d.status) : null;
            const title = d.isTerminal ? d.label : d.tool ? toolDisplayName(d.tool) : 'Session';
            // Dot is decorative (aria-hidden); accessible name is the only
            // place a screen reader hears running vs. ended. "" is honest for
            // the frame before a tab's record lands in the store.
            const spokenStatus = d.status ? `, ${statusLabel(d.status)}` : '';
            const progress =
              !d.isTerminal && d.status === 'active' ? progressBySession[tabId] : undefined;
            const snapshot = snapshots.get(tabId) ?? null;
            return (
              <button
                key={tabId}
                type="button"
                aria-label={`Switch to ${d.projectName} — ${title}${spokenStatus}`}
                aria-current={activeTabId === tabId ? 'true' : undefined}
                onClick={() => handleSelect(tabId)}
                className={styles.card}
                // One tab stop for the grid, arrows within it — both axes,
                // because it is one.
                {...roved.itemProps(index)}
              >
                {/* Header: project · tool/terminal · status */}
                <span className={styles.cardHeader}>
                  {dot && (
                    <span
                      className={styles.statusDot}
                      style={{ color: dot.color }}
                      aria-hidden="true"
                    >
                      {dot.char}
                    </span>
                  )}
                  <span className={styles.projectName}>{d.projectName}</span>
                  <span className={styles.tabTitle}>
                    {d.isTerminal ? '› ' : ''}
                    {title}
                  </span>
                </span>

                {/* Body: live terminal thumbnail, or a metadata fallback */}
                <span className={styles.cardBody}>
                  {snapshot && snapshot.length > 0 ? (
                    <pre aria-hidden="true" className={styles.thumbnail}>
                      {snapshot.join('\n')}
                    </pre>
                  ) : (
                    <span className={styles.placeholder}>
                      {progress ? (
                        <span className={styles.progress}>{progress}</span>
                      ) : (
                        <span>{d.status === 'active' ? 'Running…' : 'No preview'}</span>
                      )}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
