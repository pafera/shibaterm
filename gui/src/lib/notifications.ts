import { invoke } from '@tauri-apps/api/core';
import {
  isPermissionGranted,
  requestPermission as tauriRequestPermission,
} from '@tauri-apps/plugin-notification';
import type {
  InAppNotification,
  InAppNotificationAction,
  InAppNotificationKind,
  NotificationPermissionState,
  Session,
  TabId,
} from '../types';
import { useUiStore } from '../stores/ui';
import type { SettingsSectionId } from './settingsSections';
import { indexById } from './byId';
import { formatError } from './errors';
import { describeError, logDiagnostic, logRejection } from './diagnosticLog';

/**
 * Whether the in-app banner for a notification of this kind auto-dismisses.
 *
 * Rule: it stays up only when something is broken or being spent and the user has to decide —
 * `error` and `budget`. Everything else (`waiting`/`finished` status pings, `copied`
 * reassurance, `storage`) passes on a timer.
 */
export function shouldAutoDismiss(kind: InAppNotificationKind): boolean {
  return kind !== 'error' && kind !== 'budget';
}

/**
 * The inverse of {@link shouldAutoDismiss}: a banner that stays until the user
 * dismisses it. Named so the queue's eviction rule reads as intent — a burst of
 * status pings must never evict the one banner the user has to act on.
 */
export function isStickyKind(kind: InAppNotificationKind): boolean {
  return !shouldAutoDismiss(kind);
}

/**
 * Which queued banner the surface shows.
 *
 * The queue is FIFO by arrival, but the single visible slot always shows the
 * most recent arrival: a sticky `error`/`budget` banner otherwise holds the
 * slot and hides every later banner until it is dismissed. Sticky banners are
 * never dropped by this — they stay queued and in the notification centre, and
 * reappear as the later banners auto-dismiss.
 */
export function visibleNotification(queue: readonly InAppNotification[]): InAppNotification | null {
  return queue.length === 0 ? null : queue[queue.length - 1];
}

/** Banners the stack shows before collapsing the rest into a "+N" chip. */
export const MAX_VISIBLE_BANNERS = 3;

export interface BannerStack {
  /** Banners to render, sticky kinds pinned above transient pings. */
  shown: InAppNotification[];
  /** How many banners the stack holds back — the "+N" chip's count. */
  overflow: number;
}

/**
 * The banners the stack shows, and how many it is hiding.
 *
 * Ordering is the point: a sticky `error`/`budget` banner is pinned above the
 * transient pings and is never displaced by them, so a burst of "waiting"
 * notices cannot push the one banner the user has to act on off screen. Room
 * left after the sticky banners is filled with the newest pings — a later ping
 * is the one the user has not read yet.
 *
 * `mutedKinds` drops a kind the user silenced from the stack only; the
 * notification centre's history still records it, so muting is quiet, not loss.
 */
export function bannerStack(
  queue: readonly InAppNotification[],
  mutedKinds: readonly InAppNotificationKind[] = [],
): BannerStack {
  const visible = queue.filter((n) => !mutedKinds.includes(n.kind));
  const sticky = visible.filter((n) => isStickyKind(n.kind));
  const transient = visible.filter((n) => !isStickyKind(n.kind));
  const shownSticky = sticky.slice(-MAX_VISIBLE_BANNERS);
  const room = MAX_VISIBLE_BANNERS - shownSticky.length;
  const shownTransient = room > 0 ? transient.slice(-room) : [];
  const shown = [...shownSticky, ...shownTransient];
  return { shown, overflow: visible.length - shown.length };
}

/**
 * How long an auto-dismissing banner stays up, by kind. Copy confirmations are
 * pure reassurance — the user already has the text — so they vanish quickly.
 * Status pings keep the longer 6s window so the message is readable.
 */
export function autoDismissMs(kind: InAppNotificationKind): number {
  if (kind === 'copied') return 2500;
  // Longest body of any kind, asks the user to go somewhere — long window.
  if (kind === 'storage') return 12_000;
  return 6000;
}

/** Single-line, length-capped preview of copied text for the toast body. */
function copyPreview(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 60)}…` : oneLine;
}

/**
 * Confirm a highlight-to-copy (or Cmd+C) through the NotificationBanner.
 *
 * Coalesces: any existing copy toast is removed first, so rapid selections
 * refresh one banner instead of stacking behind the FIFO queue (App.tsx shows
 * `inAppNotifications[0]`). Frontend-originated — session_id/pane_id nulled
 * so the banner is non-routable.
 */
export function notifyCopied(text: string): void {
  const ui = useUiStore.getState();
  for (const n of ui.inAppNotifications) {
    if (n.kind === 'copied') ui.removeInAppNotification(n.id);
  }
  ui.pushInAppNotification({
    kind: 'copied',
    title: copyPreview(text),
    body: '',
    session_id: 0,
    pane_id: null,
  });
}

/**
 * Confirm that a file was written, naming where it went.
 *
 * Reuses the `copied` kind rather than adding a fifth — same auto-dismiss
 * rule, same style, no behavioural difference. The path is the whole
 * message — "saved" without a destination leaves the user hunting.
 */
export function notifySaved(path: string): void {
  const ui = useUiStore.getState();
  ui.pushInAppNotification({
    kind: 'copied',
    title: `Saved to ${path}`,
    body: '',
    session_id: 0,
    pane_id: null,
  });
}

/**
 * Tell the user about something the app decided on their behalf. Auto-dismisses
 * (see `shouldAutoDismiss`) — it reports, it doesn't ask. Frontend-originated,
 * so session_id/pane_id are nulled and the banner is non-routable.
 */
export function notifyInfo(title: string, body: string): void {
  useUiStore.getState().pushInAppNotification({
    kind: 'info',
    title,
    body,
    session_id: 0,
    pane_id: null,
  });
}

export interface NotificationTarget {
  sessionId: number;
  focusTab: boolean;
}

/**
 * Decide where clicking the in-app banner should take the user. `null` for a
 * non-routable notification: frontend-originated errors (session_id = 0) or a
 * session since deleted.
 *
 * `focusTab` is true only when the session's tab is currently in the tab bar
 * — a banner click never auto-opens closed tabs or auto-resumes sessions.
 */
export function resolveNotificationTarget(
  notification: Pick<InAppNotification, 'session_id'>,
  sessions: Session[],
  activeTabs: TabId[],
): NotificationTarget | null {
  const sessionId = notification.session_id ?? 0;
  if (sessionId <= 0) return null;
  if (!sessions.some((s) => s.id === sessionId)) return null;
  return { sessionId, focusTab: activeTabs.includes(sessionId) };
}

/**
 * Button text for each banner action. Kept beside the runner so adding an
 * action cannot forget to label it — the Record is exhaustive over the union.
 */
export const NOTIFICATION_ACTION_LABEL: Record<InAppNotificationAction, string> = {
  'wake-monitor': 'Retry',
  'open-digest': 'Open Digest',
  'open-storage-settings': 'Open Storage',
  'open-budget-settings': 'Open Budgets',
  'reveal-config': 'Reveal file',
};

/**
 * Perform a banner action. Resolves once the request has been made, not once
 * the condition clears: waking the monitor is a nudge, and whether it worked is
 * answered by the next heartbeat — which dismisses the banner on its own.
 */
export async function runNotificationAction(
  action: InAppNotificationAction,
  openSettings: (section: SettingsSectionId) => void,
): Promise<void> {
  switch (action) {
    case 'wake-monitor':
      try {
        await invoke('wake_monitor');
      } catch (err) {
        notifyError('Could not wake session tracking', err);
      }
      return;
    case 'open-digest':
      // The budget banner states a number with no breakdown; the digest has one.
      useUiStore.getState().toggleDigest('summary');
      return;
    case 'open-storage-settings':
      openSettings('storage');
      return;
    case 'open-budget-settings':
      openSettings('cost');
      return;
    case 'reveal-config':
      try {
        await invoke('reveal_app_file', { which: 'config' });
      } catch (err) {
        notifyError('Could not reveal the config file', err);
      }
      return;
  }
}

export interface ClickTarget {
  sessionId: number;
  /**
   * "open-tab": session live — attaches to its running pty.
   * "select-only": session ended/crashed — no pty to attach to, so sidebar
   * selection lands on the DetailPanel (outcome + resume) instead.
   */
  action: 'open-tab' | 'select-only';
}

/**
 * Decide where clicking a *desktop* notification should take the user. This only picks the
 * in-app destination. Unlike `resolveNotificationTarget`, a desktop click deliberately reopens
 * closed tabs — the user explicitly asked for the session.
 */
export function resolveClickTarget(sessionId: number, sessions: Session[]): ClickTarget | null {
  if (!Number.isInteger(sessionId) || sessionId <= 0) return null;
  const session = indexById(sessions).get(sessionId);
  if (!session) return null;
  const live = session.status === 'active' || session.status === 'waiting';
  return { sessionId, action: live ? 'open-tab' : 'select-only' };
}

/**
 * Surface a user-facing error via the in-app banner. Always logs it too, so a
 * bug report has an artefact even if the banner was dismissed unread, and so
 * the stack survives (the banner body, `formatError`, drops it). Frontend-
 * originated: session_id 0, pane_id null.
 *
 * Reads the store via getState() so this is callable from non-React contexts
 * (effects' .catch chains, async lib functions) without plumbing a hook through.
 */
export function notifyError(title: string, error: unknown): void {
  const body = formatError(error);
  logDiagnostic('notify_error', { title, error: describeError(error) });
  try {
    useUiStore.getState().pushInAppNotification({
      kind: 'error',
      title,
      body,
      session_id: 0,
      pane_id: null,
    });
  } catch (pushErr) {
    // Store may not be ready yet (early bootstrap crash).
    logDiagnostic('push_in_app_notification_failed', {
      title,
      error: describeError(pushErr),
    });
  }
}

function browserNotificationPermission(): NotificationPermissionState {
  if (typeof Notification !== 'undefined' && typeof Notification.permission === 'string') {
    return Notification.permission;
  }
  return 'default';
}

export async function readNotificationPermission(): Promise<NotificationPermissionState> {
  try {
    if (await isPermissionGranted()) {
      return 'granted';
    }
  } catch (err) {
    logRejection('check_notification_permission')(err);
  }
  return browserNotificationPermission();
}

export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  try {
    return await tauriRequestPermission();
  } catch (err) {
    logRejection('request_notification_permission')(err);
    return browserNotificationPermission();
  }
}

/**
 * Chrome for each notification kind: accent, icon, label.
 *
 * Shared here since two surfaces render it (banner and notification centre) —
 * a second copy is how a disk warning ends up announced as "Task finished".
 *
 * Partial: most kinds share one accent. Icon/label maps are total, so a kind
 * added to `InAppNotificationKind` without chrome is a type error.
 */
export const NOTIFICATION_KIND_ACCENT: Partial<Record<InAppNotificationKind, string>> = {
  waiting: 'var(--ui-status-waiting)',
  error: 'var(--ui-status-error)',
  // Alarm colour, not warning — this one costs money to overlook.
  budget: 'var(--ui-status-error)',
  approval: 'var(--ui-status-approval)',
  stuck: 'var(--ui-status-waiting)',
};
export const NOTIFICATION_DEFAULT_ACCENT = 'var(--ui-accent-primary)';

export const NOTIFICATION_KIND_ICON: Record<InAppNotificationKind, string> = {
  waiting: '◉',
  finished: '●',
  error: '⚠',
  copied: '✓',
  budget: '$',
  approval: '▲',
  stuck: '⧗',
  storage: '▤',
  info: 'ℹ',
};

export const NOTIFICATION_KIND_LABEL: Record<InAppNotificationKind, string> = {
  waiting: 'Waiting for input',
  finished: 'Task finished',
  error: 'Error',
  // Covers clipboard and file writes — one category. See `notifySaved`.
  copied: 'Confirmed',
  budget: 'Over budget',
  approval: 'Needs approval',
  stuck: 'May be stuck',
  storage: 'Storage',
  info: 'Heads up',
};
