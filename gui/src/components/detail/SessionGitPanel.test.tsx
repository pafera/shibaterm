import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
const notifyError = vi.fn();
vi.mock('../../lib/notifications', () => ({
  notifyError: (...args: unknown[]) => notifyError(...args),
}));
const copyToClipboard = vi.fn();
vi.mock('../../lib/clipboard', () => ({
  copyToClipboard: (...args: unknown[]) => copyToClipboard(...args),
}));

import SessionGitPanel from './SessionGitPanel';
import { useUiStore } from '../../stores/ui';
import type { ModelSpend, RevertOutcome, Session, SessionGitContext } from '../../types';

/**
 * The panel that can rewrite the user's repository.
 *
 * These tests exist because it had none. `vite.config.ts` names this file in a
 * comment as belonging in the tight coverage group "on merit" and then leaves
 * it out — the reasoning about floors was right (you cannot set a threshold a
 * file fails on day one) but the conclusion drawn was to exclude the file
 * rather than to write the tests. What follows is the arming logic, which is
 * the part a backend test cannot reach: whether two clicks can become one,
 * whether an armed button survives a session switch, and whether a refusal is
 * shown as a refusal.
 */

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 7,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/shibaterm',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status: 'ended',
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: 0,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: 'main',
  git_head_start: 'aaaa111',
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
  ...overrides,
});

const context = (overrides: Partial<SessionGitContext> = {}): SessionGitContext => ({
  is_repo: true,
  current_branch: 'main',
  head: 'bbbb222',
  repo_root: '/repos/shibaterm',
  commits: [
    {
      sha: 'bbbb222',
      short_sha: 'bbbb222',
      subject: 'Add the thing',
      author: 'x',
      timestamp: '2026-01-01T01:00:00Z',
    },
  ],
  commits_truncated: false,
  files: [],
  files_truncated: false,
  diff_unavailable: null,
  dirty_files: [],
  spend: null,
  ...overrides,
});

/** Route each command to a canned answer; a test overrides only what it is about. */
function mockCommands(over: Record<string, unknown> = {}) {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd in over) {
      const v = over[cmd];
      return typeof v === 'function' ? (v as () => unknown)() : Promise.resolve(v);
    }
    if (cmd === 'get_session_git_context') return Promise.resolve(context());
    return Promise.resolve(null);
  });
}

const revertButton = () => screen.queryByRole('button', { name: 'Revert…' });
const confirmButton = () => screen.queryByRole('button', { name: 'Confirm revert' });

beforeEach(() => {
  invokeMock.mockReset();
  notifyError.mockReset();
  copyToClipboard.mockReset();
  mockCommands();
  useUiStore.getState().clearPaletteSeed();
});

describe('SessionGitPanel arming', () => {
  it('offers the revert behind two clicks, and the first one alone changes nothing', async () => {
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));

    // Armed, not fired. The count of `revert_session_commits` calls is the
    // whole assertion — an arm that also acted would be indistinguishable from
    // a correct one in a screenshot.
    expect(confirmButton()).toBeInTheDocument();
    expect(invokeMock.mock.calls.filter((c) => c[0] === 'revert_session_commits')).toHaveLength(0);
  });

  it('explains what the revert does while the user is deciding, not after', async () => {
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    expect(screen.getByText(/Nothing is rewritten/)).toBeInTheDocument();
  });

  it('cancelling disarms without calling the backend', async () => {
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(confirmButton()).not.toBeInTheDocument();
    expect(revertButton()).toBeInTheDocument();
    expect(invokeMock.mock.calls.filter((c) => c[0] === 'revert_session_commits')).toHaveLength(0);
  });

  it('confirming reverts once and reports what landed', async () => {
    const outcome: RevertOutcome = { reverted: 2, refused: null };
    mockCommands({ revert_session_commits: outcome });
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revert' }));

    await waitFor(() =>
      expect(invokeMock.mock.calls.filter((c) => c[0] === 'revert_session_commits')).toHaveLength(
        1,
      ),
    );
    // The undo instruction is the point of the note: a revert the user cannot
    // walk back is not the "safe" operation the arming copy promised.
    expect(await screen.findByText(/Reverted 2 commits/)).toBeInTheDocument();
    expect(screen.getByText(/git reset --hard HEAD~2/)).toBeInTheDocument();
  });

  it('disarms after firing, so a second click cannot revert twice', async () => {
    mockCommands({ revert_session_commits: { reverted: 1, refused: null } });
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revert' }));

    await waitFor(() => expect(confirmButton()).not.toBeInTheDocument());
    expect(invokeMock.mock.calls.filter((c) => c[0] === 'revert_session_commits')).toHaveLength(1);
  });

  // A refusal is a populated `refused`, not a thrown error — each one names
  // something the user can fix, so it has to reach them as a sentence rather
  // than as a generic failure toast.
  it('shows a refusal as its own sentence rather than an error', async () => {
    mockCommands({
      revert_session_commits: { reverted: 0, refused: 'the worktree has uncommitted changes' },
    });
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revert' }));

    expect(await screen.findByText('the worktree has uncommitted changes')).toBeInTheDocument();
    expect(notifyError).not.toHaveBeenCalled();
  });

  it('reports a thrown revert as an error and leaves no success note', async () => {
    mockCommands({
      revert_session_commits: () => Promise.reject(new Error('git exploded')),
    });
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revert' }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledOnce());
    expect(screen.queryByText(/Reverted/)).not.toBeInTheDocument();
  });

  // The one that would be a real defect: an armed button surviving a session
  // switch means the next confirm acts on a repository the user was not
  // looking at when they armed it.
  it('disarms when the panel switches to another session', async () => {
    const { rerender } = render(<SessionGitPanel session={session({ id: 7 })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    expect(confirmButton()).toBeInTheDocument();

    rerender(<SessionGitPanel session={session({ id: 8 })} />);

    await waitFor(() => expect(confirmButton()).not.toBeInTheDocument());
  });

  it('drops a previous session‘s revert note rather than attributing it to the next', async () => {
    mockCommands({ revert_session_commits: { reverted: 1, refused: null } });
    const { rerender } = render(<SessionGitPanel session={session({ id: 7 })} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Revert…' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revert' }));
    expect(await screen.findByText(/Reverted 1 commit/)).toBeInTheDocument();

    rerender(<SessionGitPanel session={session({ id: 8 })} />);

    await waitFor(() => expect(screen.queryByText(/Reverted 1 commit/)).not.toBeInTheDocument());
  });
});

describe('SessionGitPanel gating', () => {
  it('offers no revert when the session produced no commits', async () => {
    mockCommands({ get_session_git_context: context({ commits: [] }) });
    render(<SessionGitPanel session={session()} />);
    await waitFor(() => expect(screen.getByLabelText('Session git context')).toBeInTheDocument());
    expect(revertButton()).not.toBeInTheDocument();
  });

  // Without both endpoints there is no range, and every action here acts on a
  // range. Offering one anyway would be offering something that cannot work.
  it('offers no revert when the session has no recorded base commit', async () => {
    render(<SessionGitPanel session={session({ git_head_start: null })} />);
    await waitFor(() => expect(screen.getByLabelText('Session git context')).toBeInTheDocument());
    expect(revertButton()).not.toBeInTheDocument();
  });

  it('renders nothing at all outside a worktree', async () => {
    mockCommands({ get_session_git_context: context({ is_repo: false }) });
    const { container } = render(<SessionGitPanel session={session()} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  // A fast session switch can leave the previous fetch resolving after the next
  // session is on screen. Attributing one repository's commits to another is
  // the failure the cancellation guard exists to prevent.
  it('ignores a git context that arrives after the session changed', async () => {
    let resolveFirst: (v: SessionGitContext) => void = () => {};
    invokeMock.mockImplementation((cmd: string, args: Record<string, number>) => {
      if (cmd !== 'get_session_git_context') return Promise.resolve(null);
      if (args.sessionId === 7) return new Promise<SessionGitContext>((r) => (resolveFirst = r));
      return Promise.resolve(context({ commits: [] }));
    });

    const { rerender } = render(<SessionGitPanel session={session({ id: 7 })} />);
    rerender(<SessionGitPanel session={session({ id: 8 })} />);
    resolveFirst(context());

    await waitFor(() => expect(screen.getByLabelText('Session git context')).toBeInTheDocument());
    // Session 8's context has no commits, so a revert button here would mean
    // session 7's answer won.
    expect(revertButton()).not.toBeInTheDocument();
  });
});

describe('SessionGitPanel file rows', () => {
  it('seeds the command palette with a file: query rather than searching itself', async () => {
    mockCommands({
      get_session_git_context: context({
        files: [{ path: 'src/pty_manager.rs', insertions: 3, deletions: 1 }],
      }),
    });
    render(<SessionGitPanel session={session()} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Find sessions that touched src/pty_manager.rs' }),
    );

    expect(useUiStore.getState().paletteSeed).toBe('file:src/pty_manager.rs');
  });
});

describe('SessionGitPanel per-model costs', () => {
  const spend = {
    usd: 1.5,
    commits: 1,
    per_commit_usd: 1.5,
    by_model: [],
  };

  it('shows nothing priced without a spend to attach it to', async () => {
    mockCommands({ get_session_git_context: context({ spend: null }) });
    render(<SessionGitPanel session={session()} />);
    await screen.findByLabelText('Session git context');
    expect(invokeMock.mock.calls.some((c) => c[0] === 'get_session_model_costs')).toBe(false);
  });

  it('lists one row per model, each with its own price', async () => {
    const rows: ModelSpend[] = [
      {
        model: 'claude-opus-4-6',
        sessions: 1,
        usage: { input: 1_000_000, output: 100_000, cached: 0, cache_write: 0 },
        cost: { usd: 18, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
        cache_hit_rate: null,
        cache_savings_usd: null,
      },
      {
        model: 'unpriced-model',
        sessions: 1,
        usage: { input: 10, output: 10, cached: 0, cache_write: 0 },
        cost: { usd: 0, unpriced_sessions: 1, unmeasured_sessions: 0, long_context_sessions: 0 },
        cache_hit_rate: null,
        cache_savings_usd: null,
      },
    ];
    mockCommands({
      get_session_git_context: context({ spend }),
      get_session_model_costs: rows,
    });
    render(<SessionGitPanel session={session()} />);

    expect(await screen.findByText('claude-opus-4-6')).toBeInTheDocument();
    expect(screen.getByText('unpriced-model')).toBeInTheDocument();
    expect(screen.getByText(/not priced/)).toBeInTheDocument();
  });
});

describe('a changed file', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation(async (cmd: string) =>
      cmd === 'get_session_git_context'
        ? context({ files: [{ path: 'a.txt', insertions: 1, deletions: 0 }] })
        : null,
    );
  });

  it.each([
    ['click reveals it', false, 'open_session_file'],
    ['Cmd-click edits it', true, 'edit_session_file'],
  ])('%s', async (_name, metaKey, cmd) => {
    render(<SessionGitPanel session={session()} />);
    fireEvent.click(await screen.findByTitle(/^a\.txt/), { metaKey });
    expect(invokeMock).toHaveBeenCalledWith(cmd, { sessionId: 7, path: 'a.txt' });
    const other = cmd === 'open_session_file' ? 'edit_session_file' : 'open_session_file';
    expect(invokeMock).not.toHaveBeenCalledWith(other, expect.anything());
  });
});
