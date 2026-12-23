import { describe, it, expect, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { closeSessionImpl, closeSessionsImpl } from './closeSessionImpl';
import { resolveCloseConfirm } from './confirmCloseSession';
import type { Session, SessionStatus } from '../types';

const session = (id: number, status: SessionStatus): Session =>
  ({ id, project_id: 1, tool: 'claude-code', status }) as unknown as Session;

const closeCalls = () =>
  invokeMock.mock.calls
    .filter(([cmd]) => cmd === 'close_session')
    .map(([, args]) => args.sessionId);

/** Wait for the confirm to appear, answer it, and let the closes run. */
async function answer(confirmed: boolean) {
  await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
  resolveCloseConfirm(confirmed);
}

describe('closing sessions', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(undefined);
    useUiStore.setState({ pendingCloseConfirm: null });
    useDomainStore.setState({
      sessions: [session(1, 'active'), session(2, 'waiting'), session(3, 'ended')],
      activeTabs: [],
      supportingTerminals: [],
      projects: [],
    });
  });

  // The friction tracks blast radius: an ended session has nothing left to
  // kill, so closing a dozen of them stays free.
  it('closes ended sessions with no confirmation at all', async () => {
    await closeSessionsImpl([3]);
    expect(useUiStore.getState().pendingCloseConfirm).toBeNull();
    expect(closeCalls()).toEqual([3]);
  });

  it('asks once for a whole batch, not once per session', async () => {
    const closing = closeSessionsImpl([1, 2, 3]);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    const confirm = useUiStore.getState().pendingCloseConfirm;
    // Both running ones, counted; the ended one is not part of the decision.
    expect(confirm?.sessionIds).toEqual([1, 2]);
    expect(confirm?.label).toBe('2 running sessions');
    resolveCloseConfirm(true);
    await closing;
    expect(closeCalls()).toEqual([1, 2, 3]);
  });

  it('closes nothing when the batch is declined', async () => {
    const closing = closeSessionsImpl([1, 2]);
    await answer(false);
    await closing;
    expect(closeCalls()).toEqual([]);
  });

  it('does nothing at all for an empty selection', async () => {
    await closeSessionsImpl([]);
    expect(useUiStore.getState().pendingCloseConfirm).toBeNull();
    expect(closeCalls()).toEqual([]);
  });

  // One running session keeps the label it always had — "2 running sessions"
  // for a single ⌘W would be a regression in the common case.
  it('names the session when there is only one', async () => {
    const closing = closeSessionImpl(1);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    expect(useUiStore.getState().pendingCloseConfirm?.label).not.toContain('running sessions');
    resolveCloseConfirm(true);
    await closing;
    expect(closeCalls()).toEqual([1]);
  });

  // The alternative leaves an arbitrary prefix closed with no notice.
  it('keeps going after one close fails', async () => {
    invokeMock.mockImplementation((cmd: string, args: { sessionId: number }) =>
      cmd === 'close_session' && args.sessionId === 3
        ? Promise.reject(new Error('still running'))
        : Promise.resolve(),
    );
    await closeSessionsImpl([3, 3, 3]);
    expect(closeCalls()).toEqual([3, 3, 3]);
  });
});

describe('closing a session with a busy shell tab', () => {
  const terminal = { id: 9, session_id: 3, pty_key: 'k', label: 'dev', created_at: '' };
  const withJob = (command: string | null) =>
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_terminal_foreground_jobs'
        ? Promise.resolve(command ? [{ terminal_id: 9, command }] : [])
        : Promise.resolve(),
    );

  beforeEach(() => {
    invokeMock.mockReset();
    useUiStore.setState({ pendingCloseConfirm: null });
    useDomainStore.setState({
      sessions: [session(1, 'active'), session(3, 'ended')],
      activeTabs: [],
      supportingTerminals: [terminal],
      projects: [],
    });
  });

  // The session itself has ended, but its shell tab's dev server has not.
  it('asks about the running command even when the session has ended', async () => {
    withJob('npm run dev');
    const closing = closeSessionImpl(3);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    expect(useUiStore.getState().pendingCloseConfirm).toMatchObject({
      label: 'npm run dev',
      noun: 'terminal',
    });
    resolveCloseConfirm(false);
    await closing;
    expect(closeCalls()).toEqual([]);
  });

  it('closes without asking when the shell is at its prompt', async () => {
    withJob(null);
    await closeSessionImpl(3);
    expect(closeCalls()).toEqual([3]);
  });

  // A broken probe must not make a session unclosable.
  it('closes without asking when the probe fails', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_terminal_foreground_jobs' ? Promise.reject(new Error('x')) : Promise.resolve(),
    );
    await closeSessionImpl(3);
    expect(closeCalls()).toEqual([3]);
  });

  it('names the job alongside a live session', async () => {
    useDomainStore.setState({ supportingTerminals: [{ ...terminal, session_id: 1 }] });
    withJob('cargo watch');
    const closing = closeSessionImpl(1);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    expect(useUiStore.getState().pendingCloseConfirm?.label).toMatch(/ with cargo watch$/);
    expect(useUiStore.getState().pendingCloseConfirm?.noun).toBe('session');
    resolveCloseConfirm(true);
    await closing;
    expect(closeCalls()).toEqual([1]);
  });
});
