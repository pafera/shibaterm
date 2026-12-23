import { describe, it, expect, beforeEach } from 'vitest';
import {
  autoDismissMs,
  bannerStack,
  isStickyKind,
  MAX_VISIBLE_BANNERS,
  notifyCopied,
  resolveClickTarget,
  resolveNotificationTarget,
  shouldAutoDismiss,
  visibleNotification,
} from './notifications';
import type { InAppNotification, Session } from '../types';
import { useUiStore } from '../stores/ui';

describe('shouldAutoDismiss', () => {
  it('returns false for errors (sticky)', () => {
    expect(shouldAutoDismiss('error')).toBe(false);
  });

  it('returns true for waiting', () => {
    expect(shouldAutoDismiss('waiting')).toBe(true);
  });

  it('returns true for finished', () => {
    expect(shouldAutoDismiss('finished')).toBe(true);
  });

  it('returns true for copied', () => {
    expect(shouldAutoDismiss('copied')).toBe(true);
  });

  it('lets the storage notice pass, because nothing is broken', () => {
    // It used to stick, which put an "and by the way, disk" notice in the same
    // category as "this session cannot start". Nothing is broken and nothing is
    // being spent, so it passes — with a long window, an action that opens the
    // section it names, and a place in the notification centre, which is what
    // makes a passing notice safe to pass.
    expect(shouldAutoDismiss('storage')).toBe(true);
    expect(autoDismissMs('storage')).toBeGreaterThan(autoDismissMs('waiting'));
  });

  /// The one-sentence rule, as a test: a notice interrupts only when something
  /// is broken or something is being spent.
  it('interrupts for exactly error and budget', () => {
    const sticky = (
      ['waiting', 'finished', 'error', 'copied', 'budget', 'storage'] as const
    ).filter((kind) => !shouldAutoDismiss(kind));
    expect(sticky).toEqual(['error', 'budget']);
  });
});

describe('autoDismissMs', () => {
  it('uses a short window for copy confirmations', () => {
    expect(autoDismissMs('copied')).toBe(2500);
  });

  it('uses the standard window for status pings', () => {
    expect(autoDismissMs('waiting')).toBe(6000);
    expect(autoDismissMs('finished')).toBe(6000);
    expect(autoDismissMs('error')).toBe(6000);
  });
});

describe('isStickyKind', () => {
  it('is true for exactly error and budget', () => {
    const sticky = (
      ['waiting', 'finished', 'error', 'copied', 'budget', 'storage'] as const
    ).filter(isStickyKind);
    expect(sticky).toEqual(['error', 'budget']);
  });
});

describe('visibleNotification', () => {
  it('returns null for an empty queue', () => {
    expect(visibleNotification([])).toBeNull();
  });

  // The queue is FIFO, but the single slot must show the newest arrival: a
  // sticky error/budget banner at the head otherwise hides every later banner.
  it('shows the newest arrival, so a sticky banner cannot hide later ones', () => {
    const queue = [
      notification({ id: 1, kind: 'budget', title: 'over budget' }),
      notification({ id: 2, kind: 'waiting', title: 'ping' }),
    ];
    expect(visibleNotification(queue)?.id).toBe(2);
  });

  it('falls back to the newest sticky banner when only sticky ones remain', () => {
    const queue = [notification({ id: 1, kind: 'error' }), notification({ id: 2, kind: 'budget' })];
    expect(visibleNotification(queue)?.id).toBe(2);
  });
});

describe('bannerStack', () => {
  it('pins a sticky banner above the transient pings', () => {
    const queue = [
      notification({ id: 1, kind: 'waiting', title: 'ping' }),
      notification({ id: 2, kind: 'budget', title: 'over budget' }),
    ];
    const { shown, overflow } = bannerStack(queue);
    // The sticky banner first, whatever order it arrived in.
    expect(shown.map((n) => n.kind)).toEqual(['budget', 'waiting']);
    expect(overflow).toBe(0);
  });

  it('shows at most MAX_VISIBLE_BANNERS and counts the rest as overflow', () => {
    const queue = Array.from({ length: 5 }, (_, i) =>
      notification({ id: i + 1, kind: 'waiting', title: `ping ${i}` }),
    );
    const { shown, overflow } = bannerStack(queue);
    expect(shown).toHaveLength(MAX_VISIBLE_BANNERS);
    // The newest pings are the ones the user has not read yet.
    expect(shown.map((n) => n.title)).toEqual(['ping 2', 'ping 3', 'ping 4']);
    expect(overflow).toBe(5 - MAX_VISIBLE_BANNERS);
  });

  it('never lets a burst of pings displace a sticky banner', () => {
    const queue = [
      notification({ id: 1, kind: 'budget', title: 'over budget' }),
      ...Array.from({ length: 4 }, (_, i) =>
        notification({ id: i + 2, kind: 'waiting', title: `ping ${i}` }),
      ),
    ];
    const { shown } = bannerStack(queue);
    expect(shown[0].kind).toBe('budget');
    expect(shown.map((n) => n.kind)).toContain('budget');
  });

  it('drops a muted kind from the stack', () => {
    const queue = [
      notification({ id: 1, kind: 'error', title: 'boom' }),
      notification({ id: 2, kind: 'waiting', title: 'ping' }),
    ];
    const { shown } = bannerStack(queue, ['waiting']);
    expect(shown.map((n) => n.kind)).toEqual(['error']);
  });
});

describe('notifyCopied', () => {
  beforeEach(() => {
    useUiStore.setState({ inAppNotifications: [] });
  });

  it('pushes a copied banner with a single-line preview', () => {
    notifyCopied('hello\n  world');
    const notes = useUiStore.getState().inAppNotifications;
    expect(notes).toHaveLength(1);
    expect(notes[0].kind).toBe('copied');
    expect(notes[0].title).toBe('hello world');
  });

  it('truncates long selections to 60 chars plus an ellipsis', () => {
    notifyCopied('x'.repeat(100));
    const note = useUiStore.getState().inAppNotifications[0];
    expect(note.title).toBe(`${'x'.repeat(60)}…`);
  });

  it('coalesces: a second copy replaces the first instead of stacking', () => {
    notifyCopied('first');
    notifyCopied('second');
    const notes = useUiStore.getState().inAppNotifications;
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe('second');
  });

  it('does not coalesce non-copy banners', () => {
    useUiStore.getState().pushInAppNotification({
      kind: 'waiting',
      title: 'Waiting',
      body: '',
      session_id: 0,
      pane_id: null,
    });
    notifyCopied('copied text');
    const kinds = useUiStore.getState().inAppNotifications.map((n) => n.kind);
    expect(kinds).toEqual(['waiting', 'copied']);
  });
});

function session(overrides: Partial<Session> & { id: number; project_id: number }): Session {
  return {
    tool: 'claude_code',
    pane_id: null,
    pid: null,
    cwd: '/tmp',
    bg_color: null,
    started_at: '2026-05-23T00:00:00Z',
    ended_at: null,
    status: 'active',
    external_id: null,
    title: null,
    exit_code: null,
    tab_position: null,
    auto_accept: false,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    cache_write_tokens: 0,
    subagent_tokens: 0,
    model: null,
    git_branch: null,
    git_head_start: null,
    parent_session_id: null,
    remote_host: null,
    fan_out_group: null,
    tags: null,
    transcript_missing: false,
    pending_approval: null,
    ...overrides,
  };
}

function notification(overrides: Partial<InAppNotification>): InAppNotification {
  return {
    id: 1,
    at: 0,
    kind: 'waiting',
    title: 'x',
    body: 'y',
    session_id: 0,
    pane_id: null,
    ...overrides,
  };
}

describe('resolveNotificationTarget', () => {
  const sessions: Session[] = [
    session({ id: 42, project_id: 7 }),
    session({ id: 99, project_id: 8 }),
  ];

  it('returns null for frontend errors (session_id = 0)', () => {
    expect(resolveNotificationTarget(notification({ session_id: 0 }), sessions, [42])).toBeNull();
  });

  it('returns null when the session no longer exists', () => {
    expect(resolveNotificationTarget(notification({ session_id: 123 }), sessions, [42])).toBeNull();
  });

  it('routes to the session and signals focusTab when its tab is open', () => {
    expect(resolveNotificationTarget(notification({ session_id: 42 }), sessions, [42, -3])).toEqual(
      {
        sessionId: 42,
        focusTab: true,
      },
    );
  });

  it('routes to the session but skips focusTab when its tab is closed', () => {
    expect(resolveNotificationTarget(notification({ session_id: 99 }), sessions, [42])).toEqual({
      sessionId: 99,
      focusTab: false,
    });
  });

  it('treats a missing session_id field as unroutable', () => {
    const noSessionField: Pick<InAppNotification, 'session_id'> = {
      session_id: undefined as unknown as number,
    };
    expect(resolveNotificationTarget(noSessionField, sessions, [42])).toBeNull();
  });
});

describe('resolveClickTarget', () => {
  const baseSession: Session = {
    id: 42,
    project_id: 1,
    tool: 'claude-code',
    pane_id: 7,
    pid: 123,
    cwd: '/tmp/project',
    bg_color: null,
    started_at: '2026-06-06T00:00:00Z',
    ended_at: null,
    status: 'waiting',
    external_id: null,
    title: null,
    exit_code: null,
    tab_position: null,
    auto_accept: false,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    cache_write_tokens: 0,
    subagent_tokens: 0,
    model: null,
    git_branch: null,
    git_head_start: null,
    parent_session_id: null,
    remote_host: null,
    fan_out_group: null,
    tags: null,
    transcript_missing: false,
    pending_approval: null,
  };

  it('opens the tab for an active session', () => {
    const sessions = [{ ...baseSession, status: 'active' as const }];
    expect(resolveClickTarget(42, sessions)).toEqual({
      sessionId: 42,
      action: 'open-tab',
    });
  });

  it('opens the tab for a waiting session', () => {
    expect(resolveClickTarget(42, [baseSession])).toEqual({
      sessionId: 42,
      action: 'open-tab',
    });
  });

  it('selects in sidebar only for an ended session (dead pty — no tab to attach)', () => {
    const sessions = [{ ...baseSession, status: 'ended' as const }];
    expect(resolveClickTarget(42, sessions)).toEqual({
      sessionId: 42,
      action: 'select-only',
    });
  });

  it('selects in sidebar only for a crashed session', () => {
    const sessions = [{ ...baseSession, status: 'crashed' as const }];
    expect(resolveClickTarget(42, sessions)).toEqual({
      sessionId: 42,
      action: 'select-only',
    });
  });

  it('returns null when the session has been deleted', () => {
    expect(resolveClickTarget(99, [baseSession])).toBeNull();
  });

  it('returns null for non-positive session ids', () => {
    expect(resolveClickTarget(0, [baseSession])).toBeNull();
    expect(resolveClickTarget(-3, [baseSession])).toBeNull();
  });
});
