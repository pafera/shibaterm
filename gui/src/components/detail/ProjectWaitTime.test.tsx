import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
const notifyError = vi.fn();
vi.mock('../../lib/notifications', () => ({
  notifyError: (...args: unknown[]) => notifyError(...args),
}));

import ProjectWaitTime from './ProjectWaitTime';
import type { StateDuration } from '../../types';

beforeEach(() => {
  invokeMock.mockReset();
  notifyError.mockReset();
});

describe('ProjectWaitTime', () => {
  it('renders nothing while nothing has been recorded', async () => {
    invokeMock.mockResolvedValue([]);
    const { container } = render(<ProjectWaitTime projectId={10} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('get_project_wait_time', { projectId: 10 }),
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the waiting total against the combined active+waiting time', async () => {
    const rows: StateDuration[] = [
      { state: 'active', seconds: 120 },
      { state: 'waiting', seconds: 60 },
    ];
    invokeMock.mockResolvedValue(rows);
    render(<ProjectWaitTime projectId={10} />);

    expect(await screen.findByText('Waited on you (all time)')).toBeInTheDocument();
    // 60s waiting of a 180s (120+60) total.
    expect(screen.getByText(/1m of 3m/)).toBeInTheDocument();
  });

  it('reports a failed fetch rather than hanging silently', async () => {
    invokeMock.mockRejectedValue(new Error('db locked'));
    render(<ProjectWaitTime projectId={10} />);
    await waitFor(() => expect(notifyError).toHaveBeenCalledOnce());
  });
});
