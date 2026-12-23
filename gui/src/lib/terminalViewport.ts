import type { Terminal } from '@xterm/xterm';

/**
 * The terminal's currently-visible rows as plain text, for the Overview
 * thumbnail. `buffer.active.baseY` is the viewport's top row when scrolled to
 * the bottom (the normal case), so this captures the freshest output.
 * Trailing blank lines are trimmed so the block isn't padded with empty space.
 */
export function captureViewport(term: Terminal): string[] {
  const buf = term.buffer.active;
  const top = buf.baseY;
  const out: string[] = [];
  for (let y = 0; y < term.rows; y++) {
    const line = buf.getLine(top + y);
    out.push(line ? line.translateToString(true) : '');
  }
  while (out.length > 0 && out[out.length - 1].trim() === '') out.pop();
  return out;
}
