import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { SupportingTerminal } from '../types';

const h = vi.hoisted(() => ({
  failResume: false,
  calls: [] as Array<{ cmd: string; args?: Record<string, unknown> }>,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    h.calls.push({ cmd, args });
    if (cmd === 'resume_supporting_terminal' && h.failResume) {
      throw new Error('pty spawn failed');
    }
    return undefined;
  }),
}));

import { useSessionTerminalTabs } from './useSessionTerminalTabs';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';

const terminal = (id: number, sessionId = 1): SupportingTerminal => ({
  id,
  session_id: sessionId,
  pty_key: `shell-${id}`,
  label: 'zsh',
  created_at: '2026-01-01T00:00:00Z',
});

const resumeCalls = () => h.calls.filter((c) => c.cmd === 'resume_supporting_terminal');
const tabs = () => useDomainStore.getState().activeTabs;

/** Mount the hook and let the resume promises settle. */
async function mountFor(sessionId: number | null) {
  const rendered = renderHook(({ id }) => useSessionTerminalTabs(id), {
    initialProps: { id: sessionId },
  });
  await act(async () => {});
  return rendered;
}

describe('useSessionTerminalTabs', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.calls = [];
    h.failResume = false;
    useDomainStore.setState({ supportingTerminals: [terminal(5)], activeTabs: [] });
    useUiStore.setState({ inAppNotifications: [] });
  });

  it('opens the tab of a terminal it resumed', async () => {
    await mountFor(1);

    expect(resumeCalls()).toEqual([
      { cmd: 'resume_supporting_terminal', args: { terminalId: 5, sessionId: 1 } },
    ]);
    expect(tabs()).toEqual([-5]);
  });

  it('opens no tab when the resume fails', async () => {
    // The parent session is still live, so a tab with no process behind it
    // carries no dead-session overlay: it looks ordinary, never prints a byte,
    // and can only be closed.
    h.failResume = true;
    await mountFor(1);

    expect(tabs()).toEqual([]);
    expect(useUiStore.getState().inAppNotifications.map((n) => n.title)).toEqual([
      'Failed to resume terminal',
    ]);
  });

  it('skips a terminal whose tab is already open', async () => {
    useDomainStore.setState({ activeTabs: [-5] });
    await mountFor(1);

    expect(resumeCalls()).toEqual([]);
  });

  it('does not resume the same terminal twice while the first is in flight', async () => {
    // The tab now opens only after the round trip, so `activeTabs` cannot stand
    // in for "already being handled" — re-selecting the session inside that
    // window would spawn a second process for the one terminal.
    const { rerender } = renderHook(({ id }) => useSessionTerminalTabs(id), {
      initialProps: { id: 1 as number | null },
    });
    rerender({ id: null });
    rerender({ id: 1 });
    await act(async () => {});

    expect(resumeCalls()).toHaveLength(1);
    expect(tabs()).toEqual([-5]);
  });

  it('does nothing until a session is selected', async () => {
    await mountFor(null);

    expect(resumeCalls()).toEqual([]);
    expect(tabs()).toEqual([]);
  });
});
