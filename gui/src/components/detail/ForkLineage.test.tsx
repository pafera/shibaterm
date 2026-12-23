import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ForkLineage as ForkLineageData, Session } from '../../types';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import ForkLineage from './ForkLineage';
import { useUiStore } from '../../stores/ui';

const session = (id: number, overrides: Partial<Session> = {}): Session =>
  ({
    id,
    project_id: 1,
    tool: 'claude-code',
    cwd: '/work/alpha',
    status: 'ended',
    started_at: '2026-08-01T00:00:00Z',
    ended_at: '2026-08-01T00:10:00Z',
    title: null,
    parent_session_id: null,
    fan_out_group: null,
    git_branch: null,
    ...overrides,
  }) as Session;

const answer = (lineage: ForkLineageData, group: Session[] = []) => {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'get_fork_lineage') return Promise.resolve(lineage);
    if (cmd === 'list_fan_out_group') return Promise.resolve(group);
    return Promise.resolve(null);
  });
};

beforeEach(() => {
  invokeMock.mockReset();
  useUiStore.setState({ selection: { kind: 'none' } });
});

describe('ForkLineage', () => {
  it('renders nothing for a session with no parent, no children and no fan-out group', async () => {
    answer({ parent: null, children: [] });
    const { container } = render(<ForkLineage session={session(1)} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_fork_lineage', { sessionId: 1 }),
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows the parent as a clickable link and selects it on click', async () => {
    answer({ parent: session(7, { title: 'root attempt' }), children: [] });
    render(<ForkLineage session={session(1, { parent_session_id: 7 })} />);

    const link = await screen.findByText(/root attempt/);
    fireEvent.click(link);
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 7 });
  });

  it('lists every direct child as its own clickable link', async () => {
    answer({
      parent: null,
      children: [session(2, { title: 'attempt A' }), session(3, { title: 'attempt B' })],
    });
    render(<ForkLineage session={session(1)} />);

    expect(await screen.findByText(/attempt A/)).toBeTruthy();
    expect(screen.getByText(/attempt B/)).toBeTruthy();

    fireEvent.click(screen.getByText(/attempt B/));
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 3 });
  });

  it('does not ask for a fan-out group when the session has none', async () => {
    answer({ parent: null, children: [] });
    render(<ForkLineage session={session(1, { fan_out_group: null })} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_fork_lineage', { sessionId: 1 }),
    );
    expect(invokeMock).not.toHaveBeenCalledWith('list_fan_out_group', expect.anything());
  });

  it('renders a small tree of the fan-out group, skipping a lone member', async () => {
    answer({ parent: null, children: [] }, [session(1, { fan_out_group: 'g1' })]);
    const { container } = render(<ForkLineage session={session(1, { fan_out_group: 'g1' })} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('list_fan_out_group', { group: 'g1' }),
    );
    expect(container.firstChild).toBeNull();
  });

  it('lists every sibling of the fan-out group, and the current session is not clickable', async () => {
    const current = session(1, { fan_out_group: 'g1', git_branch: 'attempt-current' });
    const sibling = session(2, { fan_out_group: 'g1', git_branch: 'attempt-other' });
    answer({ parent: null, children: [] }, [current, sibling]);
    render(<ForkLineage session={current} />);

    const currentButton = await screen.findByText('attempt-current');
    expect(currentButton.closest('button')).toBeDisabled();

    const siblingButton = screen.getByText('attempt-other');
    fireEvent.click(siblingButton);
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 2 });
  });

  it('re-fetches when the panel switches to a different session', async () => {
    answer({ parent: null, children: [] });
    const { rerender } = render(<ForkLineage session={session(1)} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_fork_lineage', { sessionId: 1 }),
    );

    rerender(<ForkLineage session={session(2)} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_fork_lineage', { sessionId: 2 }),
    );
  });

  it('treats a failed lineage lookup as empty rather than erroring', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_fork_lineage'
        ? Promise.reject(new Error('database is locked'))
        : Promise.resolve(null),
    );
    const { container } = render(<ForkLineage session={session(1)} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_fork_lineage', { sessionId: 1 }),
    );
    expect(container.firstChild).toBeNull();
  });
});
