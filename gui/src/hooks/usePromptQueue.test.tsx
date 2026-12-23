import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const deliverTextToPty = vi.fn();
vi.mock('../lib/terminalIo', () => ({
  deliverTextToPty: (...a: unknown[]) => deliverTextToPty(...a),
}));

import { usePromptQueue } from './usePromptQueue';
import { terminalBracketedPasteRegistry } from '../lib/terminalModes';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Session, ToolCapabilities } from '../types';

/**
 * `shouldDeliver` is unit-tested in ../lib/promptQueue.test.ts. What is only
 * observable through the hook is the wiring: that it reads the capability
 * matrix it fetched, that it takes the prompt off the queue as it sends (so a
 * second turn does not resend it), and that it writes a *submitted* line.
 */

const CAPS: ToolCapabilities[] = [
  {
    id: 'claude-code',
    display_name: 'Claude Code',
    available: true,
    can_resume: true,
    can_fork: true,
    has_auto_accept: true,
    authoritative_state: true,
    tracks_usage: true,
    auto_titles: true,
    discoverable: true,
  } as ToolCapabilities,
  { id: 'pi', display_name: 'pi', authoritative_state: false } as ToolCapabilities,
];

const session = (overrides: Partial<Session> = {}): Session =>
  ({ id: 1, tool: 'claude-code', status: 'active', ...overrides }) as Session;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(CAPS);
  deliverTextToPty.mockReset();
  deliverTextToPty.mockResolvedValue(true);
  useDomainStore.setState({ sessions: [session()] });
  useUiStore.setState({ promptQueues: {} });
  terminalBracketedPasteRegistry.clear();
});

/** Mount the hook and wait for its capability fetch to land. */
async function mounted() {
  const view = renderHook(() => usePromptQueue());
  await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_tool_capabilities'));
  return view;
}

function finishTurn(id = 1) {
  act(() => {
    useDomainStore.getState().updateSessionStatus(id, 'waiting');
  });
}

describe('usePromptQueue', () => {
  it('sends the next queued prompt when a turn ends, submitted', async () => {
    await mounted();
    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));

    finishTurn();

    expect(deliverTextToPty).toHaveBeenCalledWith(1, 'run the tests\r');
  });

  it('sends a multi-line prompt as one bracketed paste plus one Enter', async () => {
    // The tab has DECSET 2004 on, as an AI CLI does. Raw newlines would be read
    // as separate submissions — the first line alone, the rest typed into a
    // now-running agent — so the whole prompt goes as one paste, then one Enter.
    terminalBracketedPasteRegistry.set(1, () => true);
    await mounted();
    act(() => void useUiStore.getState().enqueuePrompt(1, 'step one\nstep two'));

    finishTurn();

    expect(deliverTextToPty).toHaveBeenCalledWith(1, '\x1b[200~step one\nstep two\x1b[201~\r');
  });

  it('sends one per turn and takes it off the queue', async () => {
    // The property the at-most-once shape exists for: a prompt still queued
    // after being sent would go out again on every later turn.
    await mounted();
    act(() => {
      useUiStore.getState().enqueuePrompt(1, 'first');
      useUiStore.getState().enqueuePrompt(1, 'second');
    });

    finishTurn();
    expect(deliverTextToPty).toHaveBeenCalledTimes(1);
    expect(useUiStore.getState().promptQueues[1]).toEqual(['second']);

    act(() => void useDomainStore.getState().updateSessionStatus(1, 'active'));
    finishTurn();
    expect(deliverTextToPty).toHaveBeenCalledTimes(2);
    expect(deliverTextToPty).toHaveBeenLastCalledWith(1, 'second\r');
    expect(useUiStore.getState().promptQueues[1]).toBeUndefined();
  });

  it('puts the prompt back when the write never reached a process', async () => {
    // At-most-once must not become at-most-zero: a rejected `write_pty`
    // delivered no bytes, so the tool cannot have seen this prompt and the
    // text must survive to the next turn rather than dying with the write.
    deliverTextToPty.mockResolvedValue(false);
    await mounted();
    act(() => {
      useUiStore.getState().enqueuePrompt(1, 'first');
      useUiStore.getState().enqueuePrompt(1, 'second');
    });

    finishTurn();
    await waitFor(() => expect(useUiStore.getState().promptQueues[1]).toEqual(['first', 'second']));
  });

  it('sends nothing for a tool whose status is inferred from the screen', async () => {
    useDomainStore.setState({ sessions: [session({ tool: 'pi' })] });
    await mounted();
    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));

    finishTurn();

    expect(deliverTextToPty).not.toHaveBeenCalled();
    expect(useUiStore.getState().promptQueues[1]).toEqual(['run the tests']);
  });

  it('sends nothing when a dormant tab is restored', async () => {
    useDomainStore.setState({ sessions: [session({ status: 'ended' })] });
    await mounted();
    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));

    finishTurn();

    expect(deliverTextToPty).not.toHaveBeenCalled();
  });

  it('sends nothing for a session with an empty queue', async () => {
    await mounted();
    finishTurn();
    expect(deliverTextToPty).not.toHaveBeenCalled();
  });

  it('stops delivering once unmounted', async () => {
    const { unmount } = await mounted();
    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));
    unmount();

    finishTurn();

    expect(deliverTextToPty).not.toHaveBeenCalled();
  });

  it('sends nothing when the capability fetch failed', async () => {
    // An unknown tool is treated as the unsafe case: the queue waits rather
    // than being typed at a guess.
    invokeMock.mockRejectedValue(new Error('offline'));
    renderHook(() => usePromptQueue());
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));

    finishTurn();

    expect(deliverTextToPty).not.toHaveBeenCalled();
  });

  // The matrix is fetched once at startup and an empty one makes
  // `shouldDeliver` false for every session, so one failed fetch used to
  // silence the queue for the whole run with nothing said.
  it('recovers when the startup capability fetch failed', async () => {
    let n = 0;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_tool_capabilities' && ++n === 1) throw new Error('x');
      return CAPS;
    });
    renderHook(() => usePromptQueue());
    await waitFor(() => expect(n).toBe(1));

    act(() => void useUiStore.getState().enqueuePrompt(1, 'run the tests'));
    finishTurn();

    await waitFor(() => expect(deliverTextToPty).toHaveBeenCalledTimes(1));
    expect(useUiStore.getState().promptQueues[1] ?? []).toEqual([]);
  });
});
