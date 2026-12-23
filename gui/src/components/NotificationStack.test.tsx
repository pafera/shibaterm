import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

import NotificationStack from './NotificationStack';
import { useDomainStore } from '../stores/domain';
import type { InAppNotification } from '../types';

const note = (over: Partial<InAppNotification>): InAppNotification => ({
  id: 1,
  at: 0,
  kind: 'waiting',
  title: 'ping',
  body: '',
  session_id: 0,
  pane_id: null,
  ...over,
});

const stack = (props: Partial<Parameters<typeof NotificationStack>[0]> = {}) => {
  const defaults = {
    queue: [] as InAppNotification[],
    mutedKinds: [] as InAppNotification['kind'][],
    activeTabs: [] as number[],
    onDismiss: vi.fn(),
    onSelectSession: vi.fn(),
    onMute: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenCentre: vi.fn(),
  };
  return render(<NotificationStack {...defaults} {...props} />);
};

beforeEach(() => {
  useDomainStore.setState({ sessions: [] });
});

describe('NotificationStack', () => {
  it('renders every shown banner, not only the newest', () => {
    stack({
      queue: [note({ id: 1, title: 'one' }), note({ id: 2, title: 'two' })],
    });
    // The single slot this replaced showed only the last arrival.
    expect(screen.getByText('one')).toBeInTheDocument();
    expect(screen.getByText('two')).toBeInTheDocument();
  });

  it('collapses the banners it cannot show into a "+N" chip that opens the centre', () => {
    const onOpenCentre = vi.fn();
    stack({
      queue: Array.from({ length: 5 }, (_, i) => note({ id: i + 1, title: `ping ${i}` })),
      onOpenCentre,
    });
    fireEvent.click(screen.getByRole('button', { name: '+2 more' }));
    expect(onOpenCentre).toHaveBeenCalledOnce();
  });

  it('hides a muted kind entirely', () => {
    stack({ queue: [note({ id: 1, kind: 'waiting', title: 'ping' })], mutedKinds: ['waiting'] });
    expect(screen.queryByText('ping')).toBeNull();
  });

  it('offers a per-kind mute on each banner', () => {
    const onMute = vi.fn();
    stack({ queue: [note({ id: 1, kind: 'error', title: 'boom' })], onMute });
    fireEvent.click(screen.getByRole('button', { name: 'Mute error banners' }));
    expect(onMute).toHaveBeenCalledWith('error');
  });
});

/**
 * A banner that vanishes mid-reach is the failure these cover: the user is
 * either hovering it or tabbed into its button, and the fixed timer does not
 * know. Leaving restarts the window in full rather than resuming it.
 */
describe('NotificationStack auto-dismiss pause', () => {
  const banner = () => screen.getByRole('status').parentElement!;

  const renderInfo = () => {
    const onDismiss = vi.fn();
    stack({ queue: [note({ id: 1, kind: 'info', title: 'Exported' })], onDismiss });
    return onDismiss;
  };

  it('holds while hovered, and restarts the timer on leave', () => {
    vi.useFakeTimers();
    try {
      const onDismiss = renderInfo();

      fireEvent.mouseOver(banner());
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();

      fireEvent.mouseOut(banner());
      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(onDismiss).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds while a button inside it has focus', () => {
    vi.useFakeTimers();
    try {
      const onDismiss = renderInfo();
      const dismiss = screen.getByRole('button', { name: 'Dismiss notification' });

      fireEvent.focus(dismiss);
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();

      fireEvent.blur(dismiss, { relatedTarget: document.body });
      act(() => {
        vi.advanceTimersByTime(6000);
      });
      expect(onDismiss).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
