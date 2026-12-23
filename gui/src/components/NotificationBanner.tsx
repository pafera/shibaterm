import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { InAppNotification } from '../types';
import {
  NOTIFICATION_DEFAULT_ACCENT,
  NOTIFICATION_KIND_ACCENT,
  NOTIFICATION_KIND_ICON,
  NOTIFICATION_KIND_LABEL,
} from '../lib/notifications';
import styles from './Banners.module.css';

interface BannerAction {
  label: string;
  /** Shown while the action is in flight. Falls back to `${label}…`. */
  pendingLabel?: string;
  run: () => void | Promise<void>;
}

interface NotificationBannerProps {
  notification: InAppNotification;
  onDismiss: () => void;
  // When defined, the banner becomes clickable (click/Enter/Space). Left
  // undefined for notifications with no routable session, so the banner
  // stays presentational.
  onActivate?: () => void;
  // A remedy as an explicit button, not a whole-banner click: an action
  // *does* something, so it must be distinguishable from navigate-there.
  action?: BannerAction;
  // Silences this banner's kind on the stack. Left undefined by callers with
  // no store to mute into (tests), which hides the button rather than
  // rendering one that does nothing.
  onMute?: () => void;
}

// How long the action button stays "running" before re-arming. Not a request
// timeout — the condition is resolved elsewhere (a woken monitor's next beat
// dismisses the banner) — but longer than the heartbeat interval, so a
// monitor that did wake has already taken the banner down first.
const ACTION_PENDING_MS = 4_000;

export default function NotificationBanner({
  notification,
  onDismiss,
  onActivate,
  action,
  onMute,
}: NotificationBannerProps) {
  const { kind } = notification;
  const accent = NOTIFICATION_KIND_ACCENT[kind] ?? NOTIFICATION_DEFAULT_ACCENT;
  const icon = NOTIFICATION_KIND_ICON[kind];
  const label = NOTIFICATION_KIND_LABEL[kind];
  const interactive = onActivate !== undefined;

  const [actionPending, setActionPending] = useState(false);
  const pendingTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (pendingTimer.current !== null) window.clearTimeout(pendingTimer.current);
    },
    [],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!onActivate) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onActivate();
    }
  };

  const handleDismissClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onDismiss();
  };

  // stopPropagation: running a remedy must never also navigate away from the
  // message explaining why it was needed.
  const handleActionClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!action || actionPending) return;
    setActionPending(true);
    void Promise.resolve(action.run()).finally(() => {
      pendingTimer.current = window.setTimeout(() => setActionPending(false), ACTION_PENDING_MS);
    });
  };

  // stopPropagation: muting is not navigating, and the banner it sits on may
  // itself be a link to the session.
  const handleMuteClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onMute?.();
  };

  return (
    // Every prop below gates on `interactive`, so this is either a labelled
    // focusable button or a plain live region. Lint can't evaluate the
    // ternary and reads the role as static.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={`${styles.notification}${interactive ? ` ${styles.notificationInteractive}` : ''}`}
      // Per-kind accent stays inline; stylesheet owns border width/style.
      style={{ borderTopColor: accent }}
      role={interactive ? 'button' : 'status'}
      aria-live={interactive ? undefined : 'polite'}
      aria-label={interactive ? `Go to ${label.toLowerCase()} session` : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={onActivate}
      onKeyDown={interactive ? handleKeyDown : undefined}
    >
      <div className={styles.notificationRow}>
        <div className={styles.notificationIcon} style={{ color: accent }}>
          {icon}
        </div>

        <div className={styles.notificationText}>
          <div className={styles.notificationKind} style={{ color: accent }}>
            {label.toUpperCase()}
          </div>
          <div className={styles.notificationTitle}>{notification.title}</div>
          <div className={styles.notificationBody}>{notification.body}</div>
        </div>

        {action && (
          <button
            type="button"
            onClick={handleActionClick}
            onKeyDown={(event) => event.stopPropagation()}
            disabled={actionPending}
            className={styles.notificationAction}
            style={{ color: accent, borderColor: accent }}
          >
            {actionPending ? (action.pendingLabel ?? `${action.label}…`) : action.label}
          </button>
        )}

        {onMute && (
          <button
            type="button"
            onClick={handleMuteClick}
            onKeyDown={(event) => event.stopPropagation()}
            className={styles.notificationMute}
            aria-label={`Mute ${label.toLowerCase()} banners`}
            title={`Mute ${label.toLowerCase()} banners`}
          >
            🔕
          </button>
        )}

        <button
          type="button"
          onClick={handleDismissClick}
          onKeyDown={(event) => event.stopPropagation()}
          className={styles.notificationDismiss}
          aria-label="Dismiss notification"
          title="Dismiss"
        >
          ×
        </button>
      </div>
    </div>
  );
}
