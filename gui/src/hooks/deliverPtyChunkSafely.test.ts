import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  buffered: [] as Array<{ id: number; bytes: Uint8Array }>,
  // What the next appendPtyChunk call should report as retained. Tests that
  // care about the un-retained path set this to false first.
  retains: true,
}));

vi.mock('../lib/ptyBuffers', () => ({
  appendPtyChunk: vi.fn((id: number, bytes: Uint8Array) => {
    if (!h.retains) return false;
    h.buffered.push({ id, bytes });
    return true;
  }),
}));

vi.mock('../lib/diagnosticLog', () => ({
  logDiagnostic: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

vi.mock('../lib/errors', () => ({
  formatError: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { invoke } from '@tauri-apps/api/core';
import { deliverPtyChunkSafely, type TerminalWrite } from './useTauriEvents';

describe('deliverPtyChunkSafely', () => {
  beforeEach(() => {
    h.buffered.length = 0;
    h.retains = true;
    vi.clearAllMocks();
  });

  it('grants credit for every delivered chunk', () => {
    // A chunk that is written but never acknowledged stalls the stream permanently.
    const grants: Array<{ id: number; bytes: number }> = [];
    const registry = new Map<number, TerminalWrite>();
    let observed: Uint8Array | null = null;
    registry.set(42, (data, done) => {
      observed = data;
      done?.();
    });

    const bytes = new Uint8Array([1, 2, 3, 4]);
    deliverPtyChunkSafely(42, bytes, registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
    });

    expect(observed).toBe(bytes);
    expect(grants).toEqual([{ id: 42, bytes: 4 }]);
  });

  it('keeps flowing when the terminal write throws — xterm 5.5 discards past 50 MB', () => {
    // Before the try/catch, xterm's "write data discarded" throw unwound the
    // Tauri event listener, unregistering it and creating mid-stream holes.
    const grants: Array<{ id: number; bytes: number }> = [];
    const errors: unknown[] = [];
    const registry = new Map<number, TerminalWrite>();
    let calls = 0;
    registry.set(7, (_data, done) => {
      calls += 1;
      if (calls === 1) throw new Error('write data discarded');
      done?.();
    });

    const first = new Uint8Array(1024);
    const second = new Uint8Array(2048);
    deliverPtyChunkSafely(7, first, registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
      onError: (_id, err) => errors.push(err),
    });
    // The listener must survive the throw and process the next chunk.
    deliverPtyChunkSafely(7, second, registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
      onError: (_id, err) => errors.push(err),
    });

    expect(calls).toBe(2);
    expect(errors).toHaveLength(1);
    // Both chunks grant credit — a dropped write still counts as handled, or
    // the reader waits forever for a byte that will never come back.
    expect(grants).toEqual([
      { id: 7, bytes: 1024 },
      { id: 7, bytes: 2048 },
    ]);
  });

  it('routes to the pre-mount buffer and grants credit synchronously when no terminal is registered', () => {
    // A newly-spawned session emits before its TerminalTab registers a write
    // callback. The bytes go to ptyBuffers, and credit is granted right away —
    // the buffer is a synchronous append, no callback to await.
    const grants: Array<{ id: number; bytes: number }> = [];
    const registry = new Map<number, TerminalWrite>();

    const bytes = new Uint8Array([9, 9, 9]);
    deliverPtyChunkSafely(11, bytes, registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
    });

    expect(h.buffered).toEqual([{ id: 11, bytes }]);
    expect(grants).toEqual([{ id: 11, bytes: 3 }]);
  });

  // A window with no claim on the tab discards a broadcast chunk instead of
  // buffering it. It must still grant: a session no window shows is
  // discarded by every window, and without a grant the reader stops
  // emitting for good. The backend floors outstanding credit at zero, so
  // several windows granting one chunk is harmless.
  it('grants credit for a chunk this window discarded', () => {
    const grants: Array<{ id: number; bytes: number }> = [];
    const registry = new Map<number, TerminalWrite>();
    h.retains = false;

    deliverPtyChunkSafely(99, new Uint8Array([1, 2]), registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
    });

    expect(h.buffered).toEqual([]);
    expect(grants).toEqual([{ id: 99, bytes: 2 }]);
  });

  it('grants credit asynchronously — only after xterm calls back', () => {
    // xterm's `write(data, cb)` fires the callback when the write is drained through its
    // internal buffer.
    const grants: Array<{ id: number; bytes: number }> = [];
    const registry = new Map<number, TerminalWrite>();
    let deferredDone: (() => void) | undefined;
    registry.set(3, (_data, done) => {
      deferredDone = done;
    });

    deliverPtyChunkSafely(3, new Uint8Array([1]), registry, {
      grantCredit: (id, len) => grants.push({ id, bytes: len }),
    });

    // Not yet granted — the terminal has not drained the write.
    expect(grants).toEqual([]);
    expect(deferredDone).toBeTypeOf('function');
    deferredDone?.();
    expect(grants).toEqual([{ id: 3, bytes: 1 }]);
  });

  // With no override, the default grant batches to one invoke per session
  // per task instead of one IPC round trip per chunk.
  it('batches the default grant to one invoke per session per task', async () => {
    const registry = new Map<number, TerminalWrite>();
    registry.set(5, (_data, done) => done?.());
    registry.set(6, (_data, done) => done?.());

    deliverPtyChunkSafely(5, new Uint8Array(10), registry);
    deliverPtyChunkSafely(5, new Uint8Array(20), registry);
    deliverPtyChunkSafely(6, new Uint8Array(7), registry);

    expect(invoke).not.toHaveBeenCalled();
    await new Promise((resolve) => setTimeout(resolve, 0));

    const calls = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'grant_pty_credit');
    expect(calls).toHaveLength(2);
    expect(calls).toContainEqual(['grant_pty_credit', { sessionId: 5, bytes: 30 }]);
    expect(calls).toContainEqual(['grant_pty_credit', { sessionId: 6, bytes: 7 }]);
  });

  // A hidden or minimised window may never run requestAnimationFrame. Credit
  // gated on it never reaches the backend, which then stops emitting.
  it('flushes credit even when animation frames never fire', async () => {
    const raf = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0);
    try {
      const registry = new Map<number, TerminalWrite>();
      registry.set(8, (_data, done) => done?.());
      for (let i = 0; i < 200; i += 1) deliverPtyChunkSafely(8, new Uint8Array(65_536), registry);

      await new Promise((resolve) => setTimeout(resolve, 0));

      const granted = vi
        .mocked(invoke)
        .mock.calls.filter(([cmd]) => cmd === 'grant_pty_credit')
        .reduce((sum, [, args]) => sum + (args as { bytes: number }).bytes, 0);
      expect(granted).toBe(200 * 65_536);
    } finally {
      raf.mockRestore();
    }
  });

  // Tabless and never retained in any window: the bytes still come back as
  // credit, so the session keeps flowing.
  it('grants credit for a tabless session through the default path', async () => {
    h.retains = false;
    const registry = new Map<number, TerminalWrite>();
    for (let i = 0; i < 200; i += 1) deliverPtyChunkSafely(21, new Uint8Array(65_536), registry);

    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(invoke).toHaveBeenCalledWith('grant_pty_credit', { sessionId: 21, bytes: 200 * 65_536 });
  });
});
