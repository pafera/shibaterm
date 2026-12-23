import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { act } from 'react';

import StatusAnnouncer from './StatusAnnouncer';
import { useDomainStore } from '../stores/domain';
import { emitDomainEvent } from '../stores/domainEvents';
import type { Project, Session } from '../types';

const project = { id: 1, name: 'shibaterm' } as unknown as Project;
const session = (id: number): Session =>
  ({ id, project_id: 1, tool: 'claude-code', status: 'active' }) as unknown as Session;

function announce(sessionId: number, status: string, previous: string | undefined) {
  act(() => {
    emitDomainEvent({
      type: 'session-status-changed',
      sessionId,
      status,
      previous,
    });
  });
}

describe('StatusAnnouncer', () => {
  beforeEach(() => {
    useDomainStore.setState({ projects: [project], sessions: [session(7)] });
  });

  it('is an empty polite live region before anything happens', () => {
    render(<StatusAnnouncer />);
    const region = screen.getByRole('status');
    // Present from the first render, and empty: a live region created at the
    // moment of the event announces nothing.
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('');
  });

  it('announces a session that starts waiting', () => {
    render(<StatusAnnouncer />);
    announce(7, 'waiting', 'active');
    expect(screen.getByRole('status')).toHaveTextContent(
      'shibaterm, claude-code is waiting for input.',
    );
  });

  it('says nothing when a session goes active', () => {
    render(<StatusAnnouncer />);
    announce(7, 'active', 'waiting');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('says nothing for a session the store does not hold', () => {
    render(<StatusAnnouncer />);
    announce(999, 'ended', 'active');
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('re-announces an identical sentence from a second session', () => {
    // Two sessions of one tool in one project finishing back to back produce
    // the same text; without the alternating suffix the region reports once.
    useDomainStore.setState({ sessions: [session(7), session(8)] });
    render(<StatusAnnouncer />);
    announce(7, 'ended', 'active');
    const first = screen.getByRole('status').textContent;
    announce(8, 'ended', 'active');
    const second = screen.getByRole('status').textContent;
    expect(first).not.toBe(second);
    expect(second?.trim()).toBe('shibaterm, claude-code has finished.');
  });

  it('ignores domain events that are not status changes', () => {
    render(<StatusAnnouncer />);
    act(() => {
      emitDomainEvent({ type: 'session-removed', sessionId: 7 });
    });
    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});
