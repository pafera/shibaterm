import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => ({
  /** What `get_pty_replay` answers: base64, or null for "nothing to repaint". */
  replay: null as string | null,
  /** Reject the request instead of answering it. */
  failReplay: false,
  /** Hold the answer so a test can act inside the request window. */
  hold: false,
  release: undefined as undefined | (() => void),
  /** Arguments the handoff asked for, so the sizing rule can be asserted. */
  replayArgs: undefined as undefined | Record<string, unknown>,
  /** Chunks the ptyBuffers module hands back at `begin()`. */
  buffered: [] as Uint8Array[],
  drainCalls: 0,
  /** What `get_pty_scrollback` answers: transcript text, or null for none. */
  scrollback: null as string | null,
  /** Reject the scrollback request instead of answering it. */
  failScrollback: false,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === 'get_pty_scrollback') {
      if (h.failScrollback) throw new Error('no transcript store');
      return h.scrollback;
    }
    if (cmd !== 'get_pty_replay') return undefined;
    h.replayArgs = args;
    if (h.hold) {
      await new Promise<void>((resolve) => {
        h.release = resolve;
      });
    }
    if (h.failReplay) throw new Error('no pty');
    return h.replay;
  }),
}));

vi.mock('./ptyBuffers', () => ({
  drainPtyChunks: vi.fn(() => {
    h.drainCalls += 1;
    return h.buffered;
  }),
  // Small cap so the drop-oldest test does not have to allocate 200 MB.
  MAX_BUFFERED_BYTES_PER_TAB: 2_000,
}));

import {
  SCROLLBACK_SEPARATOR,
  createReplayHandoff,
  encodeScrollback,
  type ReplayTarget,
} from './replayHandoff';

const TAB_ID = 1;
const bytes = (text: string) => new TextEncoder().encode(text);
const encode = (text: string) => btoa(text);

/** Minimal stand-in for the xterm instance: records what was written, in order. */
function fakeTerminal(): ReplayTarget & { writes: string[] } {
  const writes: string[] = [];
  return {
    cols: 197,
    rows: 64,
    writes,
    write(data: Uint8Array, cb?: () => void) {
      writes.push(new TextDecoder().decode(data));
      cb?.();
    },
  };
}

/** Let the `.then`/`.finally` chain inside `begin()` run to completion. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createReplayHandoff', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.replay = null;
    h.failReplay = false;
    h.hold = false;
    h.release = undefined;
    h.replayArgs = undefined;
    h.buffered = [];
    h.drainCalls = 0;
    h.scrollback = null;
    h.failScrollback = false;
  });

  it('asks for a replay sized to the grid that will render it', async () => {
    // The replay positions absolutely, so a mismatch lays it out for a terminal
    // that does not exist.
    const term = fakeTerminal();
    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(h.replayArgs).toEqual({ sessionId: TAB_ID, cols: 197, rows: 64 });
  });

  it('paints the backend screen when there is one', async () => {
    const term = fakeTerminal();
    h.replay = encode('restored screen');

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['restored screen']);
  });

  it('writes what arrived before it mounted when there is nothing to replay', async () => {
    // A freshly spawned session answers null, and the pre-mount buffer is then
    // the only source of its early output.
    const term = fakeTerminal();
    h.replay = null;
    h.buffered = [bytes('early output')];

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['early output']);
  });

  it('falls back to the pre-mount buffer when the request fails', async () => {
    const term = fakeTerminal();
    h.failReplay = true;
    h.buffered = [bytes('early output')];

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['early output']);
  });

  it('drops the pre-mount buffer when it takes the replay', async () => {
    // Those chunks were emitted before the snapshot, so the ring the replay was
    // rendered from already contains them — writing both applies them twice.
    const term = fakeTerminal();
    h.replay = encode('restored screen');
    h.buffered = [bytes('early output')];

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['restored screen']);
  });

  it('applies the replay, then flushes live output queued behind it', async () => {
    // The backend pushes to its ring before it emits, so a chunk that arrives
    // while the request is in flight may or may not already be in the
    // answer. There is no sequence number to order the two by, so both are
    // applied, replay first — discarding the replay instead left the screen
    // at an arbitrary offset into raw output.
    const term = fakeTerminal();
    h.replay = encode('stale screen');
    h.hold = true;

    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();
    handoff.accept(bytes('live output'));
    h.release?.();
    await settle();

    expect(term.writes).toEqual(['stale screen', 'live output']);
  });

  it('holds live output until the replay lands, then writes it after', async () => {
    // Ordering is the whole point: a repaint that arrived after the bytes it
    // predates would erase them.
    const term = fakeTerminal();
    h.replay = encode('restored screen');
    h.hold = true;

    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();
    expect(term.writes).toEqual([]);

    h.release?.();
    await settle();
    handoff.accept(bytes('later output'));

    expect(term.writes).toEqual(['restored screen', 'later output']);
  });

  it('writes straight through once settled', async () => {
    const term = fakeTerminal();
    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();

    handoff.accept(bytes('one'));
    handoff.accept(bytes('two'));

    expect(term.writes).toEqual(['one', 'two']);
  });

  it('writes nothing into a terminal that was disposed mid-request', async () => {
    // A tab closed within a few ms of mounting outlives its own replay request.
    const term = fakeTerminal();
    h.replay = encode('restored screen');
    h.hold = true;

    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();
    handoff.dispose();
    h.release?.();
    await settle();

    expect(term.writes).toEqual([]);
  });

  // Drain happens in begin() and dispose() releases the handoff, so
  // StrictMode's effect #1 does not empty the buffer for effect #2. Simulate
  // that remount: the second handoff still paints the backend's replay.
  it('the fresh handoff after a StrictMode-shaped remount still paints', async () => {
    h.replay = encode('restored screen');
    h.buffered = [bytes('early output')];

    // Mount #1: create, begin, then StrictMode immediately unmounts.
    const first = fakeTerminal();
    const firstHandoff = createReplayHandoff(first, TAB_ID);
    firstHandoff.begin();
    firstHandoff.dispose();

    // Mount #2: fresh terminal, fresh handoff. The pre-mount buffer is
    // already drained by #1 — that used to be the objection to StrictMode.
    // The handoff should still paint the replay backend answered with, so
    // the visible screen is not blank.
    const second = fakeTerminal();
    const secondHandoff = createReplayHandoff(second, TAB_ID);
    secondHandoff.begin();
    await settle();

    expect(first.writes).toEqual([]);
    expect(second.writes).toEqual(['restored screen']);
  });

  it('caps queued live output at the ptyBuffers ceiling by dropping oldest', async () => {
    // A slow replay used to let live output accumulate unbounded in `queued`. The cap keeps
    // the newest chunks — the ones a viewer wants to see — and drops the oldest.
    const term = fakeTerminal();
    h.hold = true;
    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();

    // Push 200 chunks of 500 bytes each (100 KB total) against a mocked
    // 2,000-byte cap. Each chunk is uniquely labelled so we can tell which
    // survived; the label overlays a filler suffix so the byte count matches.
    const chunkBytes = 500;
    const chunks: Uint8Array[] = [];
    const grantedIndexes: number[] = [];
    for (let i = 0; i < 200; i++) {
      const label = `<${i}>`;
      const chunk = new Uint8Array(chunkBytes);
      chunk.fill(0x2e); // ASCII '.', so the label is easy to find
      for (let j = 0; j < label.length; j++) chunk[j] = label.charCodeAt(j);
      chunks.push(chunk);
      handoff.accept(chunk, () => grantedIndexes.push(i));
    }

    // At the steady state four 500-byte chunks fit exactly in the 2,000-byte cap, so 196 fire
    // on the drop path and the remaining four fire on flush below.
    const droppedInQueue = grantedIndexes.length;
    expect(droppedInQueue).toBe(200 - 4);

    h.release?.();
    await settle();

    // Only the last few chunks survive the cap; the earliest indexes are gone.
    const written = term.writes.join('');
    expect(written).not.toContain('<0>');
    expect(written).not.toContain('<100>');
    expect(written).toContain('<199>');
    // Every chunk has its credit granted exactly once, delivered or dropped.
    expect(grantedIndexes.length).toBe(200);
    expect(new Set(grantedIndexes).size).toBe(200);
  });

  it('fires the write callback when the queue flushes through xterm', async () => {
    // Credit is granted on xterm's completion callback, not on enqueue —
    // otherwise a queued chunk pretends to be written before xterm sees it.
    const term = fakeTerminal();
    h.replay = encode('SCREEN');
    h.hold = true;

    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    await settle();

    const granted: number[] = [];
    handoff.accept(bytes('live'), () => granted.push(1));
    // Still queued — nothing granted yet.
    expect(granted).toEqual([]);

    h.release?.();
    await settle();

    expect(granted).toEqual([1]);
  });

  it('drains the pre-mount buffer before the request, not after', async () => {
    // Everything buffered pre-mount has to be captured as a fixed set; chunks
    // arriving from here on belong to the queue instead, and a drain that ran
    // in the `.then` would sweep up both and double-write them.
    const term = fakeTerminal();
    h.hold = true;

    createReplayHandoff(term, TAB_ID).begin();

    expect(h.drainCalls).toBe(1);
    h.release?.();
    await settle();
  });
});

describe('scrollback restore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.replay = null;
    h.failReplay = false;
    h.hold = false;
    h.release = undefined;
    h.replayArgs = undefined;
    h.buffered = [];
    h.drainCalls = 0;
    h.scrollback = null;
    h.failScrollback = false;
  });

  describe('encodeScrollback', () => {
    it('normalises stored newlines so restored lines do not staircase', () => {
      // The transcript stores `\n`; a terminal needs `\r\n`, or each line starts
      // at the column the previous one ended on.
      const out = new TextDecoder().decode(encodeScrollback('one\ntwo'));
      expect(out).toContain('one\r\ntwo');
      expect(out).not.toMatch(/[^\r]\n/);
    });

    it('marks the boundary between restored history and live output', () => {
      // Without it, pasted history is indistinguishable from the program having
      // printed it again just now.
      const out = new TextDecoder().decode(encodeScrollback('earlier'));
      expect(out.endsWith(SCROLLBACK_SEPARATOR)).toBe(true);
    });

    it('leaves an already-terminated transcript alone', () => {
      const out = new TextDecoder().decode(encodeScrollback('done\n'));
      expect(out).toBe(`done\r\n${SCROLLBACK_SEPARATOR}`);
    });
  });

  it('writes history before the screen replay, never after', async () => {
    // The screen replay positions absolutely, so the reverse order paints the
    // history over the top of the current screen.
    const term = fakeTerminal();
    h.scrollback = 'old output';
    h.replay = encode('SCREEN');

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toHaveLength(2);
    expect(term.writes[0]).toContain('old output');
    expect(term.writes[0]).toContain(SCROLLBACK_SEPARATOR);
    expect(term.writes[1]).toBe('SCREEN');
  });

  it('adds nothing when the session has no transcript', async () => {
    // A brand-new session has no history, and that must cost it neither a
    // separator nor a blank line.
    const term = fakeTerminal();
    h.replay = encode('SCREEN');

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['SCREEN']);
  });

  it('still repaints the screen when the scrollback lookup fails', async () => {
    // History is the bonus; the current screen is the thing the pane cannot do
    // without, so a failed transcript read must not take it down with it.
    const term = fakeTerminal();
    h.failScrollback = true;
    h.replay = encode('SCREEN');

    createReplayHandoff(term, TAB_ID).begin();
    await settle();

    expect(term.writes).toEqual(['SCREEN']);
  });

  it('does not write into a terminal disposed mid-request', async () => {
    // A tab closed within a few ms of mounting outlives its own replay, and
    // adding a second request widened that window.
    const term = fakeTerminal();
    h.scrollback = 'old output';
    h.replay = encode('SCREEN');

    const handoff = createReplayHandoff(term, TAB_ID);
    handoff.begin();
    handoff.dispose();
    await settle();

    expect(term.writes).toEqual([]);
  });
});
