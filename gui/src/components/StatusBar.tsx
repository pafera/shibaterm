import { lazy, Suspense, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { useVisibleTabs } from '../hooks/useVisibleTabs';
import { useUpdateCheck } from '../hooks/useUpdateCheck';
import { logRejection } from '../lib/diagnosticLog';
import { openUrl } from '@tauri-apps/plugin-opener';
import ActionsMenu from './ActionsMenu';
import NotificationCenter from './NotificationCenter';
import { useBudgetStatus } from '../hooks/useBudgetStatus';
import { useCodexRateLimits } from '../hooks/useCodexRateLimits';
import { describeRateLimits } from '../lib/tokens';
import type { ShortcutRunner } from '../hooks/useGlobalShortcuts';
import type { SettingsSectionId } from '../lib/settingsSections';
import styles from './StatusBar.module.css';

// Lazy: no-budget users (the common case) never pay for this chunk.
const BudgetMeter = lazy(() => import('./BudgetMeter'));

interface StatusBarProps {
  onOpenSettings: (section?: SettingsSectionId) => void;
  /** Dispatch for the Actions menu's rows — the same one the chords use. */
  onRunAction: ShortcutRunner;
}

function Key({ label }: { label: string }) {
  return <span className={styles.key}>{label}</span>;
}

export default function StatusBar({ onOpenSettings, onRunAction }: StatusBarProps) {
  // Both counts in one pass over `sessions`. `useShallow` keeps the re-render
  // gate on the two numbers — without it the fresh object each call fails
  // zustand's reference check and re-renders on unrelated mutations.
  const { activeCount, waitingCount } = useDomainStore(
    useShallow((s) => {
      let active = 0;
      let waiting = 0;
      for (const session of s.sessions) {
        if (session.status === 'active') active += 1;
        else if (session.status === 'waiting') waiting += 1;
      }
      return { activeCount: active, waitingCount: waiting };
    }),
  );
  const selection = useUiStore((s) => s.selection);
  const broadcastInput = useUiStore((s) => s.broadcastInput);
  const toggleBroadcastInput = useUiStore((s) => s.toggleBroadcastInput);
  // The one fact this app reports from outside the machine. Lives in the
  // status bar, not a modal: must never interrupt, and costs nothing to
  // ignore indefinitely.
  const { notice: updateNotice, dismiss: dismissUpdate } = useUpdateCheck();

  // The bell and its history: the only surface where a burst of "waiting for
  // input" is countable (the banner stack shows a few and counts the rest).
  // Open state lives in the store, not here, so the banner stack's "+N" chip
  // opens the same popover.
  const centreOpen = useUiStore((s) => s.notificationCentreOpen);
  const setCentreOpen = useUiStore((s) => s.setNotificationCentreOpen);
  const toggleCentre = useUiStore((s) => s.toggleNotificationCentre);
  const [actionsOpen, setActionsOpen] = useState(false);
  const { history, seenAt } = useUiStore(
    useShallow((s) => ({ history: s.notificationHistory, seenAt: s.notificationsSeenAt })),
  );
  const unread = useMemo(() => history.filter((n) => n.at > seenAt).length, [history, seenAt]);

  // Absent when no ceiling is configured — a meter against an invented limit
  // is worse than none. Daily preferred over monthly: the status bar has
  // room for one.
  const budget = useBudgetStatus();
  const budgetMeter = budget?.daily ?? budget?.monthly ?? null;
  const budgetWindow = budget?.daily ? 'daily' : 'monthly';
  // The plan meter a subscriber actually budgets against; absent for everyone
  // who isn't running Codex on a plan.
  const rateLimits = useCodexRateLimits();

  // Shared with App.tsx, not recomputed, so context hints below never
  // describe a different tab set than the strip shows.
  const { visibleTabs } = useVisibleTabs();
  const hasTabs = visibleTabs.length > 0;

  const contextHints = () => {
    // With tabs on screen the Actions button carries this corner; these hints
    // describe the sidebar's bare keys, which only apply while it has focus.
    if (hasTabs) return null;
    if (selection.kind === 'project') {
      return <Key label="Enter" />;
    }
    if (selection.kind === 'session') {
      return (
        <span>
          <Key label="Enter" /> resume <Key label="t" /> shell
        </span>
      );
    }
    return (
      <span>
        <Key label="/" /> filter <Key label="↑↓" /> navigate
      </span>
    );
  };

  return (
    <div className={styles.bar}>
      <span className={styles.counts}>
        {activeCount > 0 && <span className={styles.activeCount}>● {activeCount} active</span>}
        {waitingCount > 0 && <span className={styles.waitingCount}>◉ {waitingCount} waiting</span>}
        {/* Never a mode you can't see: this is a button, so the indicator
            that reports it also turns it off. */}
        {broadcastInput && (
          <button
            type="button"
            className={styles.broadcast}
            onClick={toggleBroadcastInput}
            aria-pressed={true}
            title="Every keystroke goes to all visible panes. Click to stop."
          >
            ⇉ broadcasting to all panes
          </button>
        )}
      </span>
      <span className={styles.hints}>
        {updateNotice && (
          <span className={styles.update}>
            <span>ShibaTerm {updateNotice.version} is available</span>
            {updateNotice.notes_url !== undefined && (
              <button
                type="button"
                className={styles.updateLink}
                onClick={() => {
                  // Manifest parser already refused anything not https.
                  const url = updateNotice.notes_url;
                  if (url !== undefined) openUrl(url).catch(logRejection('open_release_notes'));
                }}
              >
                release notes
              </button>
            )}
            <button
              type="button"
              className={styles.updateDismiss}
              onClick={dismissUpdate}
              aria-label={`Dismiss the notice about ShibaTerm ${updateNotice.version}`}
            >
              ✕
            </button>
          </span>
        )}
        {budgetMeter && (
          <Suspense fallback={null}>
            <BudgetMeter meter={budgetMeter} window={budgetWindow} compact />
          </Suspense>
        )}
        {rateLimits && (
          <span className={styles.rateLimits} title="Codex plan rate limits">
            {describeRateLimits(rateLimits)}
          </span>
        )}
        {contextHints()}
        <button
          type="button"
          className={styles.action}
          onClick={() => {
            setCentreOpen(false);
            setActionsOpen((open) => !open);
          }}
          aria-expanded={actionsOpen}
        >
          Actions
        </button>
        {actionsOpen && (
          <ActionsMenu
            onClose={() => setActionsOpen(false)}
            onOpenSettings={onOpenSettings}
            onRunAction={onRunAction}
          />
        )}
        <button
          type="button"
          className={styles.bell}
          onClick={() => {
            setActionsOpen(false);
            toggleCentre();
          }}
          aria-expanded={centreOpen}
          aria-label={unread === 0 ? 'Notifications' : `Notifications, ${unread} unread`}
        >
          <span aria-hidden="true">🔔</span>
          {unread > 0 && <span className={styles.unread}>{unread > 9 ? '9+' : unread}</span>}
        </button>
        {centreOpen && (
          <NotificationCenter
            onClose={() => setCentreOpen(false)}
            onOpenSettings={onOpenSettings}
          />
        )}
        <button type="button" onClick={() => onOpenSettings()} className={styles.settings}>
          <span className={styles.settingsIcon} aria-hidden="true">
            ⚙
          </span>{' '}
          Settings
        </button>
      </span>
    </div>
  );
}
