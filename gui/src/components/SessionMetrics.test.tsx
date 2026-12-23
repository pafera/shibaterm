import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

import { ProjectMetrics, SessionStats } from './SessionMetrics';
import { useDomainStore } from '../stores/domain';
import type { Session, SessionMetrics } from '../types';

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 1,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
  bg_color: null,
  started_at: '2026-07-27T10:00:00Z',
  ended_at: '2026-07-27T10:45:00Z',
  status: 'ended',
  external_id: null,
  title: null,
  exit_code: 0,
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
});

const metrics = (overrides: Partial<SessionMetrics> = {}): SessionMetrics => ({
  total: 12,
  live: 1,
  ended: 10,
  crashed: 1,
  avg_duration_secs: 1500,
  total_duration_secs: 18000,
  by_tool: [
    {
      tool: 'claude-code',
      sessions: 9,
      avg_duration_secs: 1800,
      usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    },
    {
      tool: 'codex',
      sessions: 3,
      avg_duration_secs: null,
      usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
    },
  ],
  by_week: [
    { week_start: '2026-06-08', sessions: 0 },
    { week_start: '2026-06-15', sessions: 4 },
  ],
  usage: { input: 0, output: 0, cached: 0, cache_write: 0 },
  cost: { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
  ...overrides,
});

beforeEach(() => {
  invokeMock.mockReset();
  useDomainStore.setState({
    stateDurations: {},
    stateEnteredAt: {},
    activityBySession: {},
    stuckSince: {},
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('SessionStats', () => {
  it('reports a finished session as having run to its end, not to now', () => {
    render(<SessionStats session={session()} />);
    expect(screen.getByText('Ran for')).toBeTruthy();
    expect(screen.getByText('45m')).toBeTruthy();
    expect(screen.getByText(/^Ended/)).toBeTruthy();
  });

  it('shows the exit code only once there is one', () => {
    const { rerender } = render(<SessionStats session={session()} />);
    expect(screen.getByText('Exit code')).toBeTruthy();
    rerender(<SessionStats session={session({ exit_code: null, status: 'active' })} />);
    expect(screen.queryByText('Exit code')).toBeNull();
  });

  it('folds the interval in progress into the working/waiting split', () => {
    // The store only banks an interval when it *ends*, so a session that has
    // been active for ten minutes has nothing recorded yet — the live interval
    // has to be added at render or the split reads as zero.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-27T11:00:00Z'));
    useDomainStore.setState({
      stateDurations: { 1: { waiting: 5 * 60_000 } },
      stateEnteredAt: { 1: Date.parse('2026-07-27T10:50:00Z') },
    });

    render(<SessionStats session={session({ status: 'active', ended_at: null })} />);

    expect(screen.getByText('Waiting on you')).toBeTruthy();
    expect(screen.getByText('5m')).toBeTruthy();
    expect(screen.getByText(/10m · 67%/)).toBeTruthy();
  });

  it('omits the split entirely when no transition has been observed', () => {
    render(<SessionStats session={session()} />);
    expect(screen.queryByText('Waiting on you')).toBeNull();
  });

  /**
   * The subagent share is *inside* the total, so it renders as a share of it
   * — the failure to avoid is a reader adding the two and doubling the spend.
   */
  it('shows the subagent share of the tokens as a share, not an extra', () => {
    render(
      <SessionStats
        session={session({ input_tokens: 600, output_tokens: 400, subagent_tokens: 250 })}
      />,
    );

    expect(screen.getByText('Tokens')).toBeTruthy();
    expect(screen.getByText('1.0k')).toBeTruthy();
    expect(screen.getByText('Of which subagents')).toBeTruthy();
    expect(screen.getByText('250 · 25%')).toBeTruthy();
  });

  /** A session that dispatched none must not gain a row reading "0 · —". */
  it('says nothing about subagents for a session that used none', () => {
    render(<SessionStats session={session({ input_tokens: 600, output_tokens: 400 })} />);
    expect(screen.queryByText('Of which subagents')).toBeNull();
  });

  describe('why this status', () => {
    it('names the tool a working session is running', () => {
      useDomainStore.setState({
        activityBySession: { 1: { kind: 'running_tool', detail: 'npm test' } },
      });
      render(<SessionStats session={session({ status: 'active', ended_at: null })} />);
      expect(screen.getByText(/running: npm test/)).toBeTruthy();
    });

    it('names the approval question ahead of a generic waiting reason', () => {
      render(
        <SessionStats
          session={session({
            status: 'waiting',
            ended_at: null,
            pending_approval: 'Bash: rm -rf build',
          })}
        />,
      );
      expect(screen.getByText(/approve: Bash: rm -rf build/)).toBeTruthy();
    });

    it('leads with the stuck explanation over the approval one', () => {
      useDomainStore.setState({ stuckSince: { 1: Date.now() - 5 * 60_000 } });
      render(
        <SessionStats
          session={session({
            status: 'waiting',
            ended_at: null,
            pending_approval: 'Bash: rm -rf build',
          })}
        />,
      );
      expect(screen.getByText(/may be stuck/)).toBeTruthy();
    });
  });
});

describe('ProjectMetrics', () => {
  it('summarises totals, per-tool usage, and the weekly series', async () => {
    invokeMock.mockResolvedValue(metrics());
    render(<ProjectMetrics projectId={3} />);

    await waitFor(() => expect(screen.getByText('Activity')).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith('get_session_metrics', { projectId: 3 });
    expect(screen.getByText('12 total · 1 live · 1 crashed')).toBeTruthy();
    expect(screen.getByText('25m')).toBeTruthy(); // average
    expect(screen.getByText('5h')).toBeTruthy(); // total
    expect(screen.getByText('Claude Code')).toBeTruthy();
    // A tool with nothing finished shows a dash rather than "0s".
    expect(screen.getByText('3 · avg —')).toBeTruthy();
  });

  it('says a project has no sessions rather than vanishing', async () => {
    // `null` here used to mean both "still counting" and "nothing to count",
    // so the panel changed shape as the read landed with no way to tell which
    // state it had been in.
    invokeMock.mockResolvedValue(metrics({ total: 0 }));
    render(<ProjectMetrics projectId={3} />);
    expect(await screen.findByText(/No sessions recorded/)).toBeTruthy();
  });

  it('says it is still counting before the read lands', () => {
    invokeMock.mockReturnValue(new Promise(() => {}));
    render(<ProjectMetrics projectId={3} />);
    expect(screen.getByText(/Counting sessions/)).toBeTruthy();
  });

  // A rejection left `metrics` null, which is also "still counting" — the
  // panel spun forever while a transient banner was the only clue.
  it('replaces the loading placeholder with the error', async () => {
    invokeMock.mockRejectedValueOnce(new Error('boom'));
    render(<ProjectMetrics projectId={10} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('boom');
    expect(screen.queryByText(/Counting sessions/)).toBeNull();
  });
});
