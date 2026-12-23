import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';

const push = (title: string) =>
  useUiStore.getState().pushInAppNotification({
    kind: 'waiting',
    title,
    body: '',
    session_id: 0,
    pane_id: null,
  });

const ids = () => useUiStore.getState().inAppNotifications.map((n) => n.id);

describe('in-app notification ids', () => {
  beforeEach(() => {
    useUiStore.setState({ inAppNotifications: [] });
  });

  it('never reissues an id after the queue drains', () => {
    push('first');
    const [firstId] = ids();
    useUiStore.getState().removeInAppNotification(firstId);
    expect(ids()).toEqual([]);

    push('second');
    // Positional ids restarted at 1 here, colliding with the dismissed banner.
    // The heartbeat watchdog remembers its own banner's id across ticks and
    // asks whether it is still on screen; a reused id answered "yes" for an
    // unrelated banner and suppressed a genuine re-push.
    expect(ids()[0]).toBeGreaterThan(firstId);
  });

  it('keeps issuing fresh ids after the 5-entry cap evicts older ones', () => {
    for (let i = 0; i < 8; i++) push(`n${i}`);
    const shown = ids();
    expect(shown).toHaveLength(5);
    expect(new Set(shown).size).toBe(5);
    // Strictly increasing, and the evicted ids are gone rather than recycled.
    expect([...shown].sort((a, b) => a - b)).toEqual(shown);
  });

  it('assigns ids independent of removals from the middle of the queue', () => {
    push('a');
    push('b');
    const [aId, bId] = ids();
    useUiStore.getState().removeInAppNotification(aId);
    push('c');
    const after = ids();
    expect(after).toHaveLength(2);
    expect(after[1]).toBeGreaterThan(bId);
    expect(new Set(after).size).toBe(2);
  });
});

describe('notification history', () => {
  beforeEach(() => {
    useUiStore.setState({
      inAppNotifications: [],
      notificationHistory: [],
      notificationsSeenAt: 0,
    });
  });

  /// The queue caps at five and the banner shows one, so a burst produced a
  /// single message and silently dropped the rest. The whole point of history
  /// is that "dropped from the queue" stops meaning "lost".
  it('keeps what the banner queue drops', () => {
    for (let i = 0; i < 8; i++) push(`n${i}`);
    expect(useUiStore.getState().inAppNotifications).toHaveLength(5);
    expect(useUiStore.getState().notificationHistory).toHaveLength(8);
  });

  it('is newest first', () => {
    push('old');
    push('new');
    expect(useUiStore.getState().notificationHistory.map((n) => n.title)).toEqual(['new', 'old']);
  });

  it('returns the id it assigned rather than making callers read it back', () => {
    // Three sites pushed and then read the last entry, which worked only
    // because the cap splices from the front.
    const id = push('x');
    expect(useUiStore.getState().notificationHistory[0].id).toBe(id);
  });

  it('counts unread against what has been seen', () => {
    push('a');
    push('b');
    const unreadBefore = useUiStore
      .getState()
      .notificationHistory.filter((n) => n.at > useUiStore.getState().notificationsSeenAt).length;
    expect(unreadBefore).toBe(2);

    useUiStore.getState().markNotificationsSeen();
    const unreadAfter = useUiStore
      .getState()
      .notificationHistory.filter((n) => n.at > useUiStore.getState().notificationsSeenAt).length;
    expect(unreadAfter).toBe(0);
  });

  /// A stamp from `Date.now()` at open time would mark a notification that
  /// arrived in that same millisecond as read without it having been seen.
  it('stamps seen from the newest entry, not from the clock', () => {
    push('a');
    useUiStore.getState().markNotificationsSeen();
    expect(useUiStore.getState().notificationsSeenAt).toBe(
      useUiStore.getState().notificationHistory[0].at,
    );
  });

  it('is bounded', () => {
    for (let i = 0; i < 150; i++) push(`n${i}`);
    expect(useUiStore.getState().notificationHistory.length).toBeLessThanOrEqual(100);
    // Newest survive; the tail is what is dropped.
    expect(useUiStore.getState().notificationHistory[0].title).toBe('n149');
  });

  it('clears on request', () => {
    push('a');
    useUiStore.getState().clearNotificationHistory();
    expect(useUiStore.getState().notificationHistory).toEqual([]);
  });
});

describe('duplicate banner collapse', () => {
  beforeEach(() => {
    useUiStore.setState({ inAppNotifications: [], notificationHistory: [] });
  });

  it('collapses an identical repeat into a "×N" suffix instead of queuing it again', () => {
    push('flaky heartbeat error');
    push('flaky heartbeat error');
    push('flaky heartbeat error');

    expect(useUiStore.getState().inAppNotifications).toHaveLength(1);
    expect(useUiStore.getState().inAppNotifications[0].title).toBe('flaky heartbeat error ×3');
  });

  it('reuses the original id and refreshes its timestamp on repeat', () => {
    const firstId = push('flaky heartbeat error');
    const secondId = push('flaky heartbeat error');

    expect(secondId).toBe(firstId);
  });

  it('does not collapse banners with a different kind, title, or body', () => {
    const ui = useUiStore.getState();
    ui.pushInAppNotification({
      kind: 'error',
      title: 't',
      body: 'a',
      session_id: 1,
      pane_id: null,
    });
    ui.pushInAppNotification({
      kind: 'error',
      title: 't',
      body: 'b',
      session_id: 1,
      pane_id: null,
    });
    ui.pushInAppNotification({
      kind: 'copied',
      title: 't',
      body: 'a',
      session_id: 1,
      pane_id: null,
    });
    expect(useUiStore.getState().inAppNotifications).toHaveLength(3);
  });

  // Which session first produced it is not part of the banner's identity —
  // the point is that the two look the same to whoever is reading the queue.
  it('collapses an identical banner even from a different session', () => {
    const ui = useUiStore.getState();
    ui.pushInAppNotification({
      kind: 'error',
      title: 't',
      body: 'a',
      session_id: 1,
      pane_id: null,
    });
    ui.pushInAppNotification({
      kind: 'error',
      title: 't',
      body: 'a',
      session_id: 2,
      pane_id: null,
    });
    expect(useUiStore.getState().inAppNotifications).toHaveLength(1);
    expect(useUiStore.getState().inAppNotifications[0].title).toBe('t ×2');
  });

  it('starts a fresh title once the collapsed banner is dismissed', () => {
    const firstId = push('flaky heartbeat error');
    useUiStore.getState().removeInAppNotification(firstId);
    push('flaky heartbeat error');
    expect(useUiStore.getState().inAppNotifications[0].title).toBe('flaky heartbeat error');
  });
});

describe('sticky banner retention', () => {
  beforeEach(() => {
    useUiStore.setState({ inAppNotifications: [], notificationHistory: [] });
  });

  const pushKind = (kind: 'budget' | 'waiting' | 'error', title: string) =>
    useUiStore.getState().pushInAppNotification({
      kind,
      title,
      body: '',
      session_id: 0,
      pane_id: null,
    });

  // The banner queue caps at five and shows one, so a burst of status pings used
  // to evict the budget banner the user had to act on — it survived only in the
  // notification centre history.
  it('does not evict a sticky budget banner behind a burst of status pings', () => {
    pushKind('budget', 'over budget');
    for (let i = 0; i < 6; i++) pushKind('waiting', `ping ${i}`);

    const shown = useUiStore.getState().inAppNotifications;
    expect(shown).toHaveLength(5);
    expect(shown.map((n) => n.kind)).toContain('budget');
  });

  it('drops the oldest ping, not the older sticky banner, when over the cap', () => {
    pushKind('waiting', 'ping 0');
    pushKind('budget', 'over budget');
    for (let i = 1; i < 5; i++) pushKind('waiting', `ping ${i}`);

    const titles = useUiStore.getState().inAppNotifications.map((n) => n.title);
    expect(titles).not.toContain('ping 0');
    expect(titles).toContain('over budget');
  });

  it('evicts a sticky banner only when every entry is sticky', () => {
    for (let i = 0; i < 6; i++) pushKind('error', `err ${i}`);

    expect(useUiStore.getState().inAppNotifications.map((n) => n.title)).toEqual([
      'err 1',
      'err 2',
      'err 3',
      'err 4',
      'err 5',
    ]);
  });
});

describe('per-kind mute', () => {
  beforeEach(() => {
    useUiStore.setState({
      inAppNotifications: [],
      notificationHistory: [],
      mutedNotificationKinds: [],
      notificationCentreOpen: false,
    });
  });

  it('toggles a kind muted and back', () => {
    useUiStore.getState().toggleNotificationKindMuted('waiting');
    expect(useUiStore.getState().mutedNotificationKinds).toEqual(['waiting']);
    useUiStore.getState().toggleNotificationKindMuted('waiting');
    expect(useUiStore.getState().mutedNotificationKinds).toEqual([]);
  });

  // Muting silences the banner; the notification centre still records the kind,
  // so a muted error is quiet, not lost.
  it('still records a muted kind in the history', () => {
    useUiStore.getState().toggleNotificationKindMuted('waiting');
    push('still recorded');
    expect(useUiStore.getState().notificationHistory.map((n) => n.title)).toEqual([
      'still recorded',
    ]);
  });
});

describe('notification centre open state', () => {
  beforeEach(() => {
    useUiStore.setState({ notificationCentreOpen: false });
  });

  it('opens, toggles closed, and closes on request', () => {
    useUiStore.getState().setNotificationCentreOpen(true);
    expect(useUiStore.getState().notificationCentreOpen).toBe(true);
    useUiStore.getState().toggleNotificationCentre();
    expect(useUiStore.getState().notificationCentreOpen).toBe(false);
    useUiStore.getState().setNotificationCentreOpen(true);
    useUiStore.getState().setNotificationCentreOpen(false);
    expect(useUiStore.getState().notificationCentreOpen).toBe(false);
  });
});
