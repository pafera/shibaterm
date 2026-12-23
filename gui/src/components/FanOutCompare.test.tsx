import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import FanOutCompare from './FanOutCompare';
import { useUiStore } from '../stores/ui';
import { formatUsd } from '../lib/tokens';
import { formatDuration } from '../lib/metrics';
import type { Session, SessionGitContext } from '../types';

const session = (id: number, overrides: Partial<Session> = {}): Session =>
  ({
    id,
    project_id: 1,
    tool: 'claude-code',
    cwd: '/work/alpha',
    status: 'ended',
    started_at: '2026-08-01T00:00:00Z',
    ended_at: '2026-08-01T00:10:00Z',
    input_tokens: 100,
    output_tokens: 50,
    cached_tokens: 0,
    cache_write_tokens: 0,
    subagent_tokens: 0,
    git_branch: 'attempt-claude-code',
    remote_host: null,
    fan_out_group: 'g1',
    ...overrides,
  }) as Session;

const context = (overrides: Partial<SessionGitContext> = {}): SessionGitContext =>
  ({
    is_repo: true,
    current_branch: 'attempt-claude-code',
    head: 'abc',
    repo_root: '/work/alpha',
    commits: [{ hash: 'a' }, { hash: 'b' }],
    commits_truncated: false,
    files: [{ path: 'x' }, { path: 'y' }, { path: 'z' }],
    files_truncated: false,
    diff_unavailable: null,
    dirty_files: [],
    spend: { usd: 0.42, commits: 2, per_commit_usd: null, by_model: [] },
    ...overrides,
  }) as SessionGitContext;

const answer = (sessions: Session[], ctx: SessionGitContext | Error = context()) => {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'list_fan_out_group') return Promise.resolve(sessions);
    if (cmd === 'get_session_git_context')
      return ctx instanceof Error ? Promise.reject(ctx) : Promise.resolve(ctx);
    return Promise.resolve(null);
  });
};

beforeEach(() => {
  invokeMock.mockReset();
  useUiStore.setState({ selection: { kind: 'none' }, fanOutCompare: 'g1' });
});

describe('FanOutCompare', () => {
  /// The point of a fan-out is to compare the diffs, and the N sessions it
  /// started were linked by nothing until `sessions.fan_out_group`.
  it('lists every session in the group with what distinguishes them', async () => {
    answer([session(1), session(2, { tool: 'codex', git_branch: 'attempt-codex' })]);
    render(<FanOutCompare group="g1" onClose={() => {}} />);

    expect(await screen.findByText('attempt-claude-code')).toBeTruthy();
    expect(screen.getByText('attempt-codex')).toBeTruthy();
    expect(await screen.findAllByText('3 files, 2 commits')).toHaveLength(2);
  });

  it('says a session is still running rather than showing a duration of zero', async () => {
    answer([session(1, { status: 'active', ended_at: null })]);
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText('still running')).toBeTruthy();
  });

  /// `null` usd means the price table covered nothing the session used, which
  /// is deliberately not the same as $0.
  it('says unpriced rather than zero', async () => {
    answer(
      [session(1)],
      context({ spend: { usd: null, commits: 0, per_commit_usd: null, by_model: [] } }),
    );
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText('unpriced')).toBeTruthy();
  });

  /// "No answer" is not "nothing changed", and the panel this mirrors makes the
  /// same distinction.
  it('repeats the reason a diff is unavailable rather than reporting no changes', async () => {
    answer([session(1)], context({ diff_unavailable: 'the branch was rebased' }));
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText('the branch was rebased')).toBeTruthy();
  });

  it('does not ask a remote session for a local git context', async () => {
    answer([session(1, { remote_host: 'build-box' })]);
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText('on another machine')).toBeTruthy();
    expect(invokeMock.mock.calls.map((c) => c[0])).not.toContain('get_session_git_context');
  });

  it('stops saying "reading" when the context lookup fails', async () => {
    answer([session(1)], new Error('worktree is gone'));
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText('not a worktree')).toBeTruthy();
  });

  it('jumps to a session and closes', async () => {
    answer([session(1)]);
    const onClose = vi.fn();
    render(<FanOutCompare group="g1" onClose={onClose} />);
    fireEvent.click(await screen.findByText('attempt-claude-code'));
    expect(useUiStore.getState().selection).toEqual({ kind: 'session', id: 1 });
    expect(onClose).toHaveBeenCalled();
  });

  /// The cheapest/fastest row is the baseline, not a competitor against
  /// itself; a sibling missing `spend.usd` can't win or lose the comparison.
  it('shows a delta vs the cheapest/fastest sibling, skipping unpriced ones', async () => {
    const contextsById: Record<number, SessionGitContext> = {
      1: context({ spend: { usd: 0.42, commits: 2, per_commit_usd: null, by_model: [] } }),
      2: context({ spend: { usd: 1.0, commits: 2, per_commit_usd: null, by_model: [] } }),
      3: context({ spend: { usd: null, commits: 0, per_commit_usd: null, by_model: [] } }),
    };
    invokeMock.mockImplementation((cmd: string, args: Record<string, unknown>) => {
      if (cmd === 'list_fan_out_group')
        return Promise.resolve([
          session(1, { started_at: '2026-08-01T00:00:00Z', ended_at: '2026-08-01T00:10:00Z' }),
          session(2, {
            tool: 'codex',
            git_branch: 'attempt-codex',
            started_at: '2026-08-01T00:00:00Z',
            ended_at: '2026-08-01T00:05:00Z',
          }),
          session(3, {
            tool: 'opencode',
            git_branch: 'attempt-opencode',
            started_at: '2026-08-01T00:00:00Z',
            ended_at: '2026-08-01T00:20:00Z',
          }),
        ]);
      if (cmd === 'get_session_git_context')
        return Promise.resolve(contextsById[args.sessionId as number]);
      return Promise.resolve(null);
    });
    render(<FanOutCompare group="g1" onClose={() => {}} />);

    // Cheapest ($0.42, session 1) and fastest (5 min, session 2) show no delta.
    expect(await screen.findByText(formatUsd(0.42))).toBeTruthy();
    expect(screen.getByText(formatUsd(1.0))).toBeTruthy();
    expect(screen.getByText(`(+${formatUsd(0.58)} vs cheapest)`)).toBeTruthy();

    // Session 1 (10 min) is slower than session 2 (5 min, fastest) by 5 min;
    // session 2's own row carries no "vs fastest" suffix.
    expect(screen.getByText(`(+${formatDuration(300)} vs fastest)`)).toBeTruthy();

    // Session 3 has no priced spend, so it neither wins nor gets a delta.
    expect(screen.getByText('unpriced')).toBeTruthy();
  });

  it('says so when every session in the group has been deleted', async () => {
    answer([]);
    render(<FanOutCompare group="g1" onClose={() => {}} />);
    expect(await screen.findByText(/has been deleted/)).toBeTruthy();
  });
});
