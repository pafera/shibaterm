import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import NotificationBanner from './NotificationBanner';
import type { InAppNotification, InAppNotificationKind } from '../types';

const notification = (kind: InAppNotificationKind): InAppNotification => ({
  id: 1,
  at: 0,
  kind,
  title: 'Session transcripts are using a lot of disk',
  body: '4,102 session transcripts are using 1.2 GB on disk.',
  session_id: 0,
  pane_id: null,
});

describe('NotificationBanner', () => {
  // The kind→chrome maps are total over `InAppNotificationKind`, so a kind
  // added without its own entry is a type error. This is the other half: that
  // the entry actually reaches the screen, rather than every unmapped kind
  // quietly rendering as the default it used to fall through to.
  it('announces each kind under its own label', () => {
    const { rerender } = render(
      <NotificationBanner notification={notification('storage')} onDismiss={vi.fn()} />,
    );
    expect(screen.getByText('STORAGE')).toBeInTheDocument();

    rerender(<NotificationBanner notification={notification('finished')} onDismiss={vi.fn()} />);
    expect(screen.getByText('TASK FINISHED')).toBeInTheDocument();

    rerender(<NotificationBanner notification={notification('budget')} onDismiss={vi.fn()} />);
    expect(screen.getByText('OVER BUDGET')).toBeInTheDocument();
  });

  it('is a plain live region when there is nowhere to navigate to', () => {
    // A storage notice has no session behind it, so making the banner a button
    // would promise a destination it does not have.
    render(<NotificationBanner notification={notification('storage')} onDismiss={vi.fn()} />);
    const banner = screen.getByRole('status');
    expect(banner).toHaveAttribute('aria-live', 'polite');
    expect(screen.queryByRole('button', { name: /^Go to/ })).not.toBeInTheDocument();
  });

  it('dismisses without also activating the banner behind it', () => {
    const onDismiss = vi.fn();
    const onActivate = vi.fn();
    render(
      <NotificationBanner
        notification={notification('waiting')}
        onDismiss={onDismiss}
        onActivate={onActivate}
      />,
    );
    fireEvent.click(screen.getByLabelText('Dismiss notification'));
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('runs an action without navigating away from the message explaining it', () => {
    const run = vi.fn();
    const onActivate = vi.fn();
    render(
      <NotificationBanner
        notification={notification('error')}
        onDismiss={vi.fn()}
        onActivate={onActivate}
        action={{ label: 'Wake monitor', run }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Wake monitor' }));
    expect(run).toHaveBeenCalledOnce();
    expect(onActivate).not.toHaveBeenCalled();
  });

  it('activates on Enter when it is a navigation target', () => {
    const onActivate = vi.fn();
    render(
      <NotificationBanner
        notification={notification('waiting')}
        onDismiss={vi.fn()}
        onActivate={onActivate}
      />,
    );
    fireEvent.keyDown(screen.getByRole('button', { name: /^Go to/ }), { key: 'Enter' });
    expect(onActivate).toHaveBeenCalledOnce();
  });
});
