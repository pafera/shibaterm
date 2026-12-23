import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import SessionTimeline from './SessionTimeline';
import type { SessionEvent } from '../../types';

const at = (iso: string): string => iso;

const event = (kind: string, iso: string, detail: string | null = null): SessionEvent => ({
  kind,
  detail,
  at: at(iso),
});

describe('SessionTimeline', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('renders each recorded step with a readable label', async () => {
    invokeMock.mockResolvedValue([
      event('active', '2026-08-01T00:00:00Z', 'running cargo test'),
      event('waiting', '2026-08-01T00:04:00Z', 'needs a decision'),
    ]);
    render(<SessionTimeline sessionId={7} />);

    expect(await screen.findByText('Working')).toBeInTheDocument();
    expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    expect(screen.getByText('running cargo test')).toBeInTheDocument();
    // The gap between the two steps, on the first one.
    expect(screen.getByText('4m')).toBeInTheDocument();
  });

  it('says nothing was recorded, rather than nothing happened', async () => {
    // Every session predating the events table is in this state, and an empty
    // panel said the same thing as a still-loading one. "No timeline recorded"
    // is the fact; "this session did nothing" is what an absent panel implied.
    invokeMock.mockResolvedValue([]);
    render(<SessionTimeline sessionId={7} />);
    expect(await screen.findByText(/No timeline recorded/)).toBeTruthy();
  });

  it('reports a failed lookup as an empty timeline, not as a banner', async () => {
    // A timeline that cannot load is not worth a banner — the panel around it
    // still answers everything it answered before this section existed.
    invokeMock.mockRejectedValue(new Error('db gone'));
    render(<SessionTimeline sessionId={7} />);
    expect(await screen.findByText(/No timeline recorded/)).toBeTruthy();
  });

  it('shows an unrecognised event kind rather than dropping it', async () => {
    // `kind` is deliberately an open string: a build reading a database written
    // by a newer one must show what it does not recognise.
    invokeMock.mockResolvedValue([event('compacted', '2026-08-01T00:00:00Z')]);
    render(<SessionTimeline sessionId={7} />);
    expect(await screen.findByText('compacted')).toBeInTheDocument();
  });

  it('refetches when the selected session changes', async () => {
    invokeMock.mockResolvedValue([event('active', '2026-08-01T00:00:00Z')]);
    const { rerender } = render(<SessionTimeline sessionId={1} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('list_session_events', {
        sessionId: 1,
      }),
    );

    rerender(<SessionTimeline sessionId={2} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('list_session_events', { sessionId: 2 }),
    );
  });

  it('drops a late answer for the session that is no longer selected', async () => {
    // Either order of arrival must leave the panel showing the selected session.
    let answer: (rows: SessionEvent[]) => void = () => {};
    let fail: (err: Error) => void = () => {};
    invokeMock
      .mockImplementationOnce(
        () =>
          new Promise<SessionEvent[]>((resolve) => {
            answer = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<SessionEvent[]>((_, reject) => {
            fail = reject;
          }),
      )
      .mockResolvedValue([event('waiting', '2026-08-01T00:00:00Z', 'session three')]);

    const { rerender } = render(<SessionTimeline sessionId={1} />);
    rerender(<SessionTimeline sessionId={2} />);
    rerender(<SessionTimeline sessionId={3} />);
    expect(await screen.findByText('session three')).toBeInTheDocument();

    await act(async () => {
      answer([event('active', '2026-08-01T00:00:00Z', 'session one')]);
      fail(new Error('db gone'));
    });
    expect(screen.queryByText('session one')).toBeNull();
    expect(screen.queryByText(/No timeline recorded/)).toBeNull();
    expect(screen.getByText('session three')).toBeInTheDocument();
  });
});
