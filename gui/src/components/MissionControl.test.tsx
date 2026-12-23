import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import MissionControl from './MissionControl';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { MAX_QUEUED_PROMPTS } from '../lib/promptQueue';
import type { Project, Session } from '../types';

const project: Project = { id: 1, name: 'alpha', path: '/work/alpha' } as Project;

const session = (id: number, status: Session['status'] = 'waiting'): Session =>
  ({
    id,
    project_id: 1,
    tool: 'claude-code',
    status,
    started_at: '2026-08-01T00:00:00Z',
  }) as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
  useDomainStore.setState({
    sessions: [session(10), session(20, 'active')],
    projects: [project],
    supportingTerminals: [],
    activeTabs: [],
    progressBySession: {},
    stateEnteredAt: {},
  });
  useUiStore.setState({
    promptQueues: {},
    missionControlActive: true,
    selection: { kind: 'none' },
    pendingCloseConfirm: null,
  });
});

describe('Mission Control actions', () => {
  /// The board held progress, activity and state-age while the app shipped a
  /// prompt queue, a close path and a detail panel — so watching four sessions
  /// meant leaving the board to act on any of them.
  it('queues a prompt from the card', () => {
    render(<MissionControl />);
    const input = screen.getAllByLabelText(/Queue a prompt/)[0];
    fireEvent.change(input, { target: { value: 'run the tests' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(useUiStore.getState().promptQueues[10]).toEqual(['run the tests']);
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('says why a prompt was refused rather than dropping it silently', () => {
    useUiStore.setState({
      promptQueues: { 10: Array.from({ length: MAX_QUEUED_PROMPTS }, (_, i) => `p${i}`) },
    });
    render(<MissionControl />);
    const input = screen.getAllByLabelText(/Queue a prompt/)[0];
    // The placeholder says how many are already waiting; the label does not,
    // because a screen reader should not have to re-hear the count per card.
    expect((input as HTMLInputElement).placeholder).toContain(String(MAX_QUEUED_PROMPTS));
    fireEvent.change(input, { target: { value: 'one more' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('ignores an empty prompt', () => {
    render(<MissionControl />);
    const input = screen.getAllByLabelText(/Queue a prompt/)[0];
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(useUiStore.getState().promptQueues[10]).toBeUndefined();
  });

  /// A route, not a duplicate: the diff, the metrics and the timeline live in
  /// the detail panel and are not worth a second implementation on a card.
  it('leaves the overlay on the session detail', () => {
    render(<MissionControl />);
    fireEvent.click(screen.getAllByLabelText(/Open details/)[0]);
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 10 });
    expect(useUiStore.getState().missionControlActive).toBe(false);
  });

  /// Killing a live session's children is the one destructive action in this
  /// app that cannot be deferred into the trash, so it confirms.
  it('asks before stopping a live session', async () => {
    render(<MissionControl />);
    fireEvent.click(screen.getAllByLabelText(/^Stop/)[0]);
    await waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
  });

  it('keeps the card itself a single control', () => {
    // A button inside a button is invalid markup, and every action has to be
    // reachable without also firing the card's own resume.
    const { container } = render(<MissionControl />);
    expect(container.querySelector('button button')).toBeNull();
  });
});
