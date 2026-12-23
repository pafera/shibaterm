import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import { useCloseTab } from './useCloseTab';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { resolveCloseConfirm } from '../lib/confirmCloseSession';
import type { Session } from '../types';

const terminal = { id: 4, session_id: 2, pty_key: 'k', label: 'dev', created_at: '' };

const closedTerminals = () =>
  invokeMock.mock.calls
    .filter(([cmd]) => cmd === 'close_supporting_terminal')
    .map(([, args]) => args.terminalId);

function withJob(command: string | null) {
  invokeMock.mockImplementation((cmd: string) =>
    cmd === 'get_terminal_foreground_jobs'
      ? Promise.resolve(command ? [{ terminal_id: 4, command }] : [])
      : Promise.resolve(),
  );
}

describe('closing a shell tab', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    useUiStore.setState({ pendingCloseConfirm: null });
    useDomainStore.setState({
      sessions: [{ id: 2, status: 'active' } as Session],
      supportingTerminals: [terminal],
      activeTabs: [2, -4],
    });
  });

  it('asks before killing a foreground job, and keeps it on cancel', async () => {
    withJob('npm run dev');
    const { result } = renderHook(() => useCloseTab());
    const closing = result.current(-4);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    expect(useUiStore.getState().pendingCloseConfirm).toMatchObject({
      label: 'npm run dev',
      noun: 'terminal',
    });
    resolveCloseConfirm(false);
    await closing;
    expect(closedTerminals()).toEqual([]);
    expect(useDomainStore.getState().activeTabs).toContain(-4);
  });

  it('closes on confirm', async () => {
    withJob('npm run dev');
    const { result } = renderHook(() => useCloseTab());
    const closing = result.current(-4);
    await vi.waitFor(() => expect(useUiStore.getState().pendingCloseConfirm).not.toBeNull());
    resolveCloseConfirm(true);
    await closing;
    expect(closedTerminals()).toEqual([4]);
  });

  it('closes a shell at its prompt without asking', async () => {
    withJob(null);
    const { result } = renderHook(() => useCloseTab());
    await result.current(-4);
    expect(useUiStore.getState().pendingCloseConfirm).toBeNull();
    expect(closedTerminals()).toEqual([4]);
  });
});
