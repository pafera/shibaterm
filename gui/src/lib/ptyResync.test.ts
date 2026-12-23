import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';

/**
 * After a backpressure drop the backend resumes a pane with CAN and a screen repaint. The pane
 * has no resync code of its own: it relies on xterm's parser treating CAN as an abort from any
 * state, which this pins against the version we ship.
 */
function written(term: Terminal, data: Uint8Array): Promise<void> {
  return new Promise((resolve) => term.write(data, resolve));
}

function row(term: Terminal, y: number): string {
  return term.buffer.active.getLine(y)?.translateToString(true) ?? '';
}

const enc = new TextEncoder();
const CAN = 0x18;

describe('resync after a dropped stream', () => {
  it.each([
    ['an unterminated OSC', '\x1b]0;half a title'],
    ['a half-written CSI', '\x1b[38;5;19'],
    ['a truncated UTF-8 character', '€'],
  ])('CAN discards %s so the repaint lands intact', async (_what, cut) => {
    const term = new Terminal({ cols: 20, rows: 3, allowProposedApi: true });
    const bytes = enc.encode(cut);
    // A UTF-8 character loses its last byte; sequences stop where they are.
    const truncated = cut === '€' ? bytes.slice(0, bytes.length - 1) : bytes;
    await written(term, truncated);
    await written(term, Uint8Array.of(CAN, ...enc.encode('\x1b[H\x1b[2Jrepainted')));
    expect(row(term, 0)).toBe('repainted');
    term.dispose();
  });
});
