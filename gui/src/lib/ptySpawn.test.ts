import { describe, expect, it, beforeEach } from 'vitest';
import { appendPtyChunk, drainPtyChunks, setOpenTabs, _resetForTest } from './ptyBuffers';
import { spawnPtyForTab } from './ptySpawn';

describe('spawnPtyForTab', () => {
  beforeEach(() => _resetForTest());

  it('retains output the spawn produces before its tab exists', async () => {
    setOpenTabs([1]);
    await spawnPtyForTab(2, async () => {
      // Stands in for the backend having spawned the process and its first
      // bytes arriving while the invoke is still in flight.
      appendPtyChunk(2, new Uint8Array([7]));
    });
    expect(drainPtyChunks(2).length).toBe(1);
  });

  it('abandons the claim when the spawn fails, and rethrows', async () => {
    // A failed spawn opens no tab, so anything retained for it would never be
    // drained by anyone.
    setOpenTabs([1]);
    const boom = new Error('tool not found on PATH');
    await expect(
      spawnPtyForTab(2, async () => {
        appendPtyChunk(2, new Uint8Array([7]));
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(drainPtyChunks(2)).toEqual([]);
    appendPtyChunk(2, new Uint8Array([8]));
    expect(drainPtyChunks(2)).toEqual([]);
  });

  it('passes the spawn result through to the caller', async () => {
    expect(await spawnPtyForTab(-3, async () => 'ok')).toBe('ok');
  });
});
