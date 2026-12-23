import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import AttentionInbox from './AttentionInbox';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Project, Session } from '../types';

const projectA: Project = { id: 1, name: 'alpha', path: '/work/alpha' } as Project;
const projectB: Project = { id: 2, name: 'beta', path: '/work/beta' } as Project;

const session = (id: number, projectId: number, status: Session['status'] = 'waiting'): Session =>
  ({
    id,
    project_id: projectId,
    tool: 'claude-code',
    status,
    started_at: '2026-08-01T00:00:00Z',
  }) as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue([]);
  useDomainStore.setState({
    sessions: [session(10, 1), session(20, 2), session(30, 1, 'active')],
    projects: [projectA, projectB],
    supportingTerminals: [],
    activeTabs: [],
    progressBySession: {},
    // 10 entered waiting more recently than 20 — the inbox must still list 20 first.
    stateEnteredAt: { 10: 2000, 20: 1000 },
  });
  useUiStore.setState({
    selection: { kind: 'none' },
    attentionInboxOpenOnLaunch: false,
  });
});

describe('Attention Inbox', () => {
  it('lists only waiting sessions, oldest wait first, across projects', () => {
    render(<AttentionInbox />);
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(screen.getByLabelText(/Resume waiting session: beta/)).toBeTruthy();
    const labels = rows.map((r) => r.textContent);
    expect(labels[0]).toContain('beta');
    expect(labels[1]).toContain('alpha');
  });

  it('resumes the session on click', async () => {
    render(<AttentionInbox />);
    fireEvent.click(screen.getByLabelText(/Resume waiting session: beta/));
    await waitFor(() =>
      expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 20 }),
    );
  });

  it('persists the launch-view preference through the checkbox', () => {
    render(<AttentionInbox />);
    const checkbox = screen.getByRole('checkbox');
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    fireEvent.click(checkbox);
    expect(useUiStore.getState().attentionInboxOpenOnLaunch).toBe(true);
  });

  it('says so when nothing is waiting', () => {
    useDomainStore.setState({ sessions: [session(30, 1, 'active')] });
    render(<AttentionInbox />);
    expect(screen.getByText('Nothing waiting')).toBeTruthy();
  });
});
