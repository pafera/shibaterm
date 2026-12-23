import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  /** Rejected by the tests that exercise the post-spawn failure path. */
  failListing: false,
  /** Runs while `list_supporting_terminals` is in flight — the claim window. */
  duringListing: undefined as undefined | (() => void),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'spawn_shell') return 5;
    if (cmd === 'list_supporting_terminals') {
      h.duringListing?.();
      if (h.failListing) throw new Error('database is locked');
      return [];
    }
    return undefined;
  }),
}));

import { useSpawnShell } from './useSpawnShell';
import { useDomainStore } from '../stores/domain';
import { appendPtyChunk, drainPtyChunks, setOpenTabs, _resetForTest } from '../lib/ptyBuffers';

describe('useSpawnShell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.failListing = false;
    h.duringListing = undefined;
    _resetForTest();
    useDomainStore.setState({ sessions: [], supportingTerminals: [], activeTabs: [] });
  });

  it('retains the shell output that lands before its tab opens', async () => {
    setOpenTabs([]);
    h.duringListing = () => appendPtyChunk(-5, new Uint8Array([7]));
    const { result } = renderHook(() => useSpawnShell());

    await expect(result.current(1)).resolves.toBe(5);

    // The shell's first prompt arrives inside the spawn→openTab window; it is
    // the reason the claim exists at all.
    expect(drainPtyChunks(-5)).toHaveLength(1);
  });

  it('releases the claim when the work after the spawn fails', async () => {
    // `expectTab` is only ever retired by the tab it stood in for arriving, so
    // a rejection between the claim and `openTab` left this window buffering
    // that terminal to the 2 MB cap for the rest of the run.
    setOpenTabs([]);
    h.failListing = true;
    h.duringListing = () => appendPtyChunk(-5, new Uint8Array([7]));
    const { result } = renderHook(() => useSpawnShell());

    await expect(result.current(1)).rejects.toThrow('database is locked');

    expect(drainPtyChunks(-5)).toEqual([]);
    // ...and the gate is shut again, so nothing accumulates from here either.
    appendPtyChunk(-5, new Uint8Array([8]));
    expect(drainPtyChunks(-5)).toEqual([]);
  });

  it('opens no tab when the work after the spawn fails', async () => {
    h.failListing = true;
    const { result } = renderHook(() => useSpawnShell());

    await expect(result.current(1)).rejects.toThrow();

    expect(useDomainStore.getState().activeTabs).toEqual([]);
  });
});
