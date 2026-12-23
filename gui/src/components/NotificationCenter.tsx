import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/shallow';
import { useUiStore } from '../stores/ui';
import { useDomainStore } from '../stores/domain';
import { timeAgo } from '../lib/time';
import { activateOnKey } from '../lib/aria';
import {
  NOTIFICATION_ACTION_LABEL,
  NOTIFICATION_DEFAULT_ACCENT,
  NOTIFICATION_KIND_ACCENT,
  NOTIFICATION_KIND_ICON,
  NOTIFICATION_KIND_LABEL,
  resolveNotificationTarget,
  runNotificationAction,
} from '../lib/notifications';
import { logRejection } from '../lib/diagnosticLog';
import type { SettingsSectionId } from '../lib/settingsSections';
import styles from './NotificationCenter.module.css';

/**
 * Everything that has been notified this session, newest first. One banner
 * is visible at a time and the queue caps at five, so this is the only place
 * to see what got silently dropped.
 *
 * Session-scoped and in-memory: a notification restored from a previous
 * launch would name a session that may no longer exist.
 */
export default function NotificationCenter({
  onClose,
  onOpenSettings,
}: {
  onClose: () => void;
  onOpenSettings: (section: SettingsSectionId) => void;
}) {
  const { history, clearHistory, markSeen, setActiveTab, setSelection, muted, toggleMuted } =
    useUiStore(
      useShallow((s) => ({
        history: s.notificationHistory,
        clearHistory: s.clearNotificationHistory,
        markSeen: s.markNotificationsSeen,
        setActiveTab: s.setActiveTab,
        setSelection: s.setSelection,
        muted: s.mutedNotificationKinds,
        toggleMuted: s.toggleNotificationKindMuted,
      })),
    );
  const { sessions, activeTabs } = useDomainStore(
    useShallow((s) => ({ sessions: s.sessions, activeTabs: s.activeTabs })),
  );
  const panelRef = useRef<HTMLDivElement>(null);

  // Marked read on open, not close: the panel is a list, read at a glance.
  useEffect(() => {
    markSeen();
  }, [markSeen]);

  // Not a `useModalDismiss`/`useFocusTrap` dialog: a popover dismissed by
  // Escape or clicking away; trapping focus would be heavier than this holds.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    // Capture: a click on the bell that opened it must not both close this
    // and re-open it from the button's own handler.
    window.addEventListener('mousedown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown, true);
    };
  }, [onClose]);

  return (
    <div ref={panelRef} className={styles.panel} role="region" aria-label="Notifications">
      <div className={styles.header}>
        <span className={styles.title}>Notifications</span>
        <button
          type="button"
          className={styles.clear}
          onClick={clearHistory}
          disabled={history.length === 0}
        >
          Clear
        </button>
      </div>

      {/* The one place a muted kind can be unmuted: muting removes the banner
          that would have carried its own toggle. */}
      {muted.length > 0 && (
        <div className={styles.mutedRow} role="group" aria-label="Muted notification kinds">
          <span className={styles.mutedLabel}>Muted</span>
          {muted.map((kind) => (
            <button
              key={kind}
              type="button"
              className={styles.unmute}
              onClick={() => toggleMuted(kind)}
              aria-label={`Unmute ${NOTIFICATION_KIND_LABEL[kind]} banners`}
            >
              {NOTIFICATION_KIND_LABEL[kind]} ✕
            </button>
          ))}
        </div>
      )}

      {history.length === 0 ? (
        <div className={styles.empty}>Nothing yet this session.</div>
      ) : (
        <ul className={styles.list}>
          {history.map((n) => {
            const target = resolveNotificationTarget(n, sessions, activeTabs);
            const go = target
              ? () => {
                  if (target.focusTab) setActiveTab(target.sessionId);
                  setSelection({ kind: 'session', id: target.sessionId });
                  onClose();
                }
              : undefined;
            return (
              <li
                key={n.id}
                className={styles.row}
                data-interactive={go ? 'true' : undefined}
                style={{
                  borderLeftColor: NOTIFICATION_KIND_ACCENT[n.kind] ?? NOTIFICATION_DEFAULT_ACCENT,
                }}
                {...(go
                  ? { role: 'button', tabIndex: 0, onClick: go, onKeyDown: activateOnKey(go) }
                  : {})}
              >
                <span className={styles.icon} aria-hidden="true">
                  {NOTIFICATION_KIND_ICON[n.kind]}
                </span>
                <span className={styles.text}>
                  <span className={styles.rowTitle}>{n.title}</span>
                  {n.body && <span className={styles.body}>{n.body}</span>}
                  <span className={styles.meta}>
                    {NOTIFICATION_KIND_LABEL[n.kind]} · {timeAgo(new Date(n.at).toISOString())}
                  </span>
                </span>
                {n.action && (
                  <button
                    type="button"
                    className={styles.action}
                    onClick={(e) => {
                      // The row itself may navigate; the action is its own
                      // gesture and must not also fire that.
                      e.stopPropagation();
                      const act = n.action;
                      if (act) {
                        runNotificationAction(act, onOpenSettings).catch(
                          logRejection('notification_action'),
                        );
                      }
                      onClose();
                    }}
                  >
                    {NOTIFICATION_ACTION_LABEL[n.action]}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
