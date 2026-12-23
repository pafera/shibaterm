import { describe, expect, it, beforeEach } from 'vitest';
import {
  appendPtyChunk,
  drainPtyChunks,
  deletePtyBuffer,
  expectTab,
  MAX_BUFFERED_BYTES_PER_TAB,
  setOpenTabs,
  stopExpectingTab,
  _resetForTest,
} from './ptyBuffers';

describe('ptyBuffers', () => {
  beforeEach(() => _resetForTest());

  it('returns empty array when draining an unknown tab', () => {
    expect(drainPtyChunks(42)).toEqual([]);
  });

  it('appends chunks and drains them in order', () => {
    appendPtyChunk(1, new Uint8Array([1, 2]));
    appendPtyChunk(1, new Uint8Array([3, 4]));
    const drained = drainPtyChunks(1);
    expect(drained.length).toBe(2);
    expect(Array.from(drained[0])).toEqual([1, 2]);
    expect(Array.from(drained[1])).toEqual([3, 4]);
  });

  it('clears the buffer after drain', () => {
    appendPtyChunk(1, new Uint8Array([1]));
    drainPtyChunks(1);
    expect(drainPtyChunks(1)).toEqual([]);
  });

  it('isolates buffers per tabId', () => {
    appendPtyChunk(1, new Uint8Array([1]));
    appendPtyChunk(2, new Uint8Array([2]));
    expect(drainPtyChunks(1).length).toBe(1);
    expect(drainPtyChunks(2).length).toBe(1);
  });

  it('deletePtyBuffer removes pending chunks', () => {
    appendPtyChunk(1, new Uint8Array([1]));
    deletePtyBuffer(1);
    expect(drainPtyChunks(1)).toEqual([]);
  });

  it('caps total buffered bytes per tab, evicting oldest chunks first', () => {
    // A tab whose TerminalTab never mounts (no registry write callback) would
    // otherwise accumulate every pty_output chunk forever — the renderer-side
    // memory leak. Six quarter-cap chunks overflow the cap; the two oldest must
    // be dropped, leaving the four most recent.
    const chunkBytes = Math.floor(MAX_BUFFERED_BYTES_PER_TAB / 4);
    for (let i = 0; i < 6; i++) {
      const chunk = new Uint8Array(chunkBytes);
      chunk[0] = i; // tag each chunk so we can identify which survived
      appendPtyChunk(1, chunk);
    }

    const drained = drainPtyChunks(1);
    const total = drained.reduce((n, c) => n + c.length, 0);

    expect(total).toBeLessThanOrEqual(MAX_BUFFERED_BYTES_PER_TAB);
    expect(drained.map((c) => c[0])).toEqual([2, 3, 4, 5]);
  });

  it('retains the most recent chunk even if it alone exceeds the cap', () => {
    appendPtyChunk(1, new Uint8Array([0])); // tiny, will be evicted
    const huge = new Uint8Array(MAX_BUFFERED_BYTES_PER_TAB + 100);
    huge[0] = 9;
    appendPtyChunk(1, huge);

    const drained = drainPtyChunks(1);
    expect(drained.length).toBe(1);
    expect(drained[0][0]).toBe(9);
  });

  describe('the open-tab gate', () => {
    it('buffers everything until the window declares its tabs', () => {
      // A unit test, and the moments before the first store update, are both
      // "not wired up yet" — the gate must not swallow output there.
      appendPtyChunk(1, new Uint8Array([1]));
      expect(drainPtyChunks(1).length).toBe(1);
    });

    it('ignores chunks for tabs this window does not have open', () => {
      // The backend broadcasts a tab no window has claimed yet, so every other
      // window sees those chunks. Retaining them is up to 2 MB per tab of heap
      // nothing will ever drain.
      setOpenTabs([1]);
      appendPtyChunk(2, new Uint8Array([2]));
      expect(drainPtyChunks(2)).toEqual([]);
      appendPtyChunk(1, new Uint8Array([1]));
      expect(drainPtyChunks(1).length).toBe(1);
    });

    it('drops what it had buffered for a tab that has since closed', () => {
      setOpenTabs([1, 2]);
      appendPtyChunk(1, new Uint8Array([1]));
      appendPtyChunk(2, new Uint8Array([2]));
      setOpenTabs([1]);
      expect(drainPtyChunks(2)).toEqual([]);
      expect(drainPtyChunks(1).length).toBe(1);
    });

    it('lets a newly opened tab through immediately', () => {
      // The sync is driven off the store rather than an effect precisely so
      // that the first bytes of a freshly spawned session are not dropped.
      setOpenTabs([1]);
      setOpenTabs([1, 2]);
      appendPtyChunk(2, new Uint8Array([2]));
      expect(drainPtyChunks(2).length).toBe(1);
    });
  });

  describe('a tab claimed for a spawn in flight', () => {
    it('keeps output produced before the tab is open', () => {
      // The gap the claim exists for: every spawn path invokes the backend
      // first and opens the tab only once the process exists, so a shell's
      // first prompt is emitted while the gate is still shut.
      setOpenTabs([1]);
      expectTab(2);
      appendPtyChunk(2, new Uint8Array([2]));
      setOpenTabs([1, 2]);
      expect(drainPtyChunks(2).length).toBe(1);
    });

    it('survives an unrelated tab opening or closing in the meantime', () => {
      // `setOpenTabs` drops buffers for tabs it does not list, and a claimed
      // tab is by definition not listed yet.
      expectTab(2);
      appendPtyChunk(2, new Uint8Array([2]));
      setOpenTabs([1]);
      appendPtyChunk(2, new Uint8Array([3]));
      expect(drainPtyChunks(2).length).toBe(2);
    });

    it('drops the claim once the tab it stood in for is open', () => {
      // Otherwise a claim outlives the spawn and keeps buffering for a tab that
      // has since been closed — the leak the gate was added to close.
      expectTab(2);
      setOpenTabs([2]);
      setOpenTabs([]);
      appendPtyChunk(2, new Uint8Array([2]));
      expect(drainPtyChunks(2)).toEqual([]);
    });

    it('drops what it retained when the spawn fails and no tab is coming', () => {
      setOpenTabs([1]);
      expectTab(2);
      appendPtyChunk(2, new Uint8Array([2]));
      stopExpectingTab(2);
      expect(drainPtyChunks(2)).toEqual([]);
      appendPtyChunk(2, new Uint8Array([3]));
      expect(drainPtyChunks(2)).toEqual([]);
    });

    it('does not claim a tab that is already open, so nothing outlives the spawn', () => {
      // `resumeDormantSession` spawns into a pane that is already mounted. A
      // claim recorded there is never retired — `setOpenTabs` retires one when
      // the tab arrives, and this tab arrived first — so it would keep the
      // buffer alive for a tab that has since closed.
      setOpenTabs([1]);
      expectTab(1);
      setOpenTabs([]);
      appendPtyChunk(1, new Uint8Array([1]));
      expect(drainPtyChunks(1)).toEqual([]);
    });

    it('leaves an already-open tab alone when a claim on it is abandoned', () => {
      // `resumeDormantSession` claims a tab that is already mounted; a failed
      // resume there must not throw away the live session's buffered output.
      setOpenTabs([1]);
      expectTab(1);
      appendPtyChunk(1, new Uint8Array([1]));
      stopExpectingTab(1);
      expect(drainPtyChunks(1).length).toBe(1);
    });

    it('survives one of two concurrent claims failing (double-click resume)', () => {
      // Two spawns in flight for the same tab (a double-clicked resume
      // button) each claim it; the first one to fail must not retire the
      // second's still-live claim and wipe what it already buffered.
      expectTab(5);
      expectTab(5);
      appendPtyChunk(5, new Uint8Array([1]));
      stopExpectingTab(5); // first spawn failed
      appendPtyChunk(5, new Uint8Array([2]));
      expect(drainPtyChunks(5).length).toBe(2);
    });
  });
});
