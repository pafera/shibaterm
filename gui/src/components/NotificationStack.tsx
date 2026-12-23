import { useState } from 'react';
import NotificationBanner from './NotificationBanner';
import { useNotificationAutoDismiss } from '../hooks/useAppChrome';
import {
  NOTIFICATION_ACTION_LABEL,
  bannerStack,
  resolveNotificationTarget,
  runNotificationAction,
} from '../lib/notifications';
import { useDomainStore } from '../stores/domain';
import type { InAppNotification, InAppNotificationKind, TabId } from '../types';
import type { SettingsSectionId } from '../lib/settingsSections';
import styles from './Banners.module.css';

interface NotificationStackProps {
  queue: readonly InAppNotification[];
  mutedKinds: readonly InAppNotificationKind[];
  activeTabs: TabId[];
  /** The store's own remove action — stable, so each banner's timer keys on it. */
  onDismiss: (id: number) => void;
  onSelectSession: (sessionId: number, focusTab: boolean) => void;
  onMute: (kind: InAppNotificationKind) => void;
  onOpenSettings: (section: SettingsSectionId) => void;
  onOpenCentre: () => void;
}

/**
 * The attention-aware banner stack: every banner that is not muted, sticky
 * kinds pinned above the transient pings, and a "+N" chip for the ones that do
 * not fit. The ordering and the mute filter live in `bannerStack`.
 *
 * A stack, not the single slot this replaced: with one visible banner a second
 * notice could only be seen by dismissing the first, so a burst of status pings
 * hid everything but the last one.
 */
export default function NotificationStack({
  queue,
  mutedKinds,
  activeTabs,
  onDismiss,
  onSelectSession,
  onMute,
  onOpenSettings,
  onOpenCentre,
}: NotificationStackProps) {
  const { shown, overflow } = bannerStack(queue, mutedKinds);
  if (shown.length === 0 && overflow === 0) return null;
  return (
    <div className={styles.stack}>
      {shown.map((notification) => (
        <BannerSlot
          key={notification.id}
          notification={notification}
          activeTabs={activeTabs}
          onDismiss={onDismiss}
          onSelectSession={onSelectSession}
          onMute={onMute}
          onOpenSettings={onOpenSettings}
        />
      ))}
      {overflow > 0 && (
        <button type="button" className={styles.more} onClick={onOpenCentre}>
          +{overflow} more
        </button>
      )}
    </div>
  );
}

/**
 * One banner. A component of its own so each owns its auto-dismiss timer — a
 * single hook over the whole stack would re-arm every timer on each render and
 * never fire.
 */
function BannerSlot({
  notification,
  activeTabs,
  onDismiss,
  onSelectSession,
  onMute,
  onOpenSettings,
}: {
  notification: InAppNotification;
  activeTabs: TabId[];
  onDismiss: (id: number) => void;
  onSelectSession: (sessionId: number, focusTab: boolean) => void;
  onMute: (kind: InAppNotificationKind) => void;
  onOpenSettings: (section: SettingsSectionId) => void;
}) {
  const [paused, setPaused] = useState(false);
  useNotificationAutoDismiss(notification, onDismiss, paused);
  // Subscribed, not a one-off read: a session deleted while its banner is up
  // must stop the banner offering to navigate to it.
  const sessions = useDomainStore((s) => s.sessions);
  const target = resolveNotificationTarget(notification, sessions, activeTabs);
  const onActivate = target
    ? () => {
        onSelectSession(target.sessionId, target.focusTab);
        onDismiss(notification.id);
      }
    : undefined;
  // Action *tag* carried, closure bound here — the store never holds a function.
  const tag = notification.action;
  const action = tag
    ? {
        label: NOTIFICATION_ACTION_LABEL[tag],
        run: () => runNotificationAction(tag, onOpenSettings),
      }
    : undefined;
  return (
    // Hover or focus holds the banner: the timer must not fire while the user
    // is reading it or reaching for its action button. Leaving restarts the
    // full window rather than resuming a part-elapsed one.
    //
    // The handlers track presence, they are not an interaction of their own —
    // every control inside is a real button.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPaused(false);
      }}
    >
      <NotificationBanner
        notification={notification}
        onDismiss={() => onDismiss(notification.id)}
        onActivate={onActivate}
        action={action}
        onMute={() => onMute(notification.kind)}
      />
    </div>
  );
}
