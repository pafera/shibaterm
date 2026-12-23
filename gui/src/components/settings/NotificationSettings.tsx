import { NotificationsConfig } from '../../types';
import { requestNotificationPermission } from '../../lib/notifications';
import { Helper, SectionHeader, SettingRow, Toggle } from './controls';
import styles from '../SettingsPanel.module.css';

type NotificationKey = 'enabled' | 'notify_on_finish' | 'notify_on_waiting' | 'notify_on_stuck';

const TOGGLES: { label: string; key: NotificationKey }[] = [
  { label: 'Enable', key: 'enabled' },
  { label: 'On finish', key: 'notify_on_finish' },
  { label: 'On waiting', key: 'notify_on_waiting' },
  { label: 'On stuck', key: 'notify_on_stuck' },
];

/** Longest stuck threshold offered; past a day the badge would never show. */
const MAX_STUCK_MINS = 1440;

const PERMISSION_LABEL: Record<string, string> = {
  granted: 'Granted',
  denied: 'Denied',
};

interface NotificationSettingsProps {
  notifications: NotificationsConfig;
  onChange: (patch: Partial<NotificationsConfig>) => void;
  permission: string;
  onPermissionChange: (permission: NotificationPermission) => void;
}

export default function NotificationSettings({
  notifications,
  onChange,
  permission,
  onPermissionChange,
}: NotificationSettingsProps) {
  const requestPermission = async () => {
    onPermissionChange(await requestNotificationPermission());
  };

  const toggle = async (key: NotificationKey) => {
    const next = !notifications[key];
    onChange({ [key]: next });
    // Ask exactly when enabling: earlier has no context, later drops the first notification.
    if (key === 'enabled' && next) await requestPermission();
  };

  return (
    <>
      <SectionHeader title="NOTIFICATIONS" />
      <Helper tight>
        Background sessions use OS desktop notifications. When ShibaTerm is frontmost, waiting and
        finished updates appear as a banner at the top of the window instead.
      </Helper>
      {TOGGLES.map(({ label, key }) => (
        <SettingRow key={key} label={label}>
          <Toggle
            label={label}
            on={notifications[key]}
            onToggle={() => void toggle(key)}
            // The per-event toggles are meaningless while notifications are off.
            disabled={key !== 'enabled' && !notifications.enabled}
          />
        </SettingRow>
      ))}
      <SettingRow label="Stuck after (min)">
        <input
          type="number"
          min={0}
          max={MAX_STUCK_MINS}
          aria-label="Minutes without transcript activity before a session is marked stuck"
          value={notifications.stuck_after_mins}
          onChange={(e) => {
            const mins = Math.round(Number(e.target.value));
            if (Number.isFinite(mins) && mins >= 0 && mins <= MAX_STUCK_MINS) {
              onChange({ stuck_after_mins: mins });
            }
          }}
        />
      </SettingRow>
      <Helper tight>
        A session still Active whose transcript has not moved this long gets a stuck badge — a hung
        tool, or a very long command. 0 turns it off. &ldquo;On stuck&rdquo; also sends a
        notification.
      </Helper>
      <SettingRow label="Quiet hours">
        <span className={styles.quietHoursRow}>
          <input
            type="time"
            aria-label="Quiet hours start"
            value={notifications.quiet_hours_start ?? ''}
            onChange={(e) => onChange({ quiet_hours_start: e.target.value || null })}
            disabled={!notifications.enabled}
          />
          <span aria-hidden="true">–</span>
          <input
            type="time"
            aria-label="Quiet hours end"
            value={notifications.quiet_hours_end ?? ''}
            onChange={(e) => onChange({ quiet_hours_end: e.target.value || null })}
            disabled={!notifications.enabled}
          />
        </span>
      </SettingRow>
      <Helper tight>
        No desktop notification fires while the clock is in this window. An end before the start
        means overnight (e.g. 22:00 – 08:00). Leave both blank to disable.
      </Helper>
      <div className={styles.permissionRow}>
        <span className={styles.rowLabel}>Desktop permission</span>
        <span className={styles.permissionValue} data-permission={permission}>
          {PERMISSION_LABEL[permission] ?? 'Not granted'}
        </span>
      </div>
      {permission !== 'granted' && (
        <div className={styles.permissionPrompt}>
          <div className={styles.permissionPromptText}>
            {permission === 'denied'
              ? 'Desktop notifications are currently blocked by the OS. Foreground banners still work; re-enable desktop alerts in system settings if needed.'
              : 'Grant OS permission so background AI sessions can trigger desktop notifications.'}
          </div>
          <button
            type="button"
            className={styles.permissionPromptButton}
            onClick={() => void requestPermission()}
          >
            {permission === 'denied' ? 'Try again' : 'Grant'}
          </button>
        </div>
      )}
    </>
  );
}
