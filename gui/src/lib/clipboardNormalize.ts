import type { Terminal } from '@xterm/xterm';

// Vertical framers used by TUI panels. Horizontal box-drawing and corners are
// intentionally not stripped — they appear on standalone border rows that the
// blank-run collapse handles.
const FRAMER_LEADING = /^[│┃║┆┇┊┋╎╏▌▐]\s*/;
const FRAMER_TRAILING = /\s*[│┃║┆┇┊┋╎╏▌▐]$/;

export function normalizeLines(lines: string[]): string {
  // Strip trailing spaces/tabs first — translateToString(trimRight) only
  // drops unwritten cells, not literal padding from TUI repaints. Trim
  // before framer-strip so the trailing regex still matches at $
  // (e.g. "│ hello │   ").
  const stripped = lines.map((line) =>
    line
      .replace(/[ \t]+$/, '')
      .replace(FRAMER_LEADING, '')
      .replace(FRAMER_TRAILING, ''),
  );

  // Collapse runs of blank lines to at most one blank line.
  const collapsed: string[] = [];
  for (const line of stripped) {
    if (line === '' && collapsed.length > 0 && collapsed[collapsed.length - 1] === '') {
      continue;
    }
    collapsed.push(line);
  }

  // Trim leading and trailing blank lines.
  let start = 0;
  let end = collapsed.length;
  while (start < end && collapsed[start] === '') start++;
  while (end > start && collapsed[end - 1] === '') end--;

  return collapsed.slice(start, end).join('\n');
}

function extractLogicalLines(terminal: Terminal): string[] {
  const sel = terminal.getSelectionPosition();
  if (!sel) return [];

  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  let current = '';

  for (let y = sel.start.y; y <= sel.end.y; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;

    const xStart = y === sel.start.y ? sel.start.x : 0;
    const xEnd = y === sel.end.y ? sel.end.x : line.length;
    const rowText = line.translateToString(true, xStart, xEnd);

    current += rowText;

    // isWrapped on row y+1 means it continues row y; peek ahead (if still in
    // selection) to decide whether to flush or keep accumulating.
    const next = y + 1 <= sel.end.y ? buffer.getLine(y + 1) : undefined;
    const nextIsContinuation = next?.isWrapped === true;

    if (!nextIsContinuation) {
      lines.push(current);
      current = '';
    }
  }

  // Trailing partial guard against exotic wrap states (last row normally flushes).
  if (current !== '') lines.push(current);

  return lines;
}

export function normalizeSelection(terminal: Terminal): string {
  return normalizeLines(extractLogicalLines(terminal));
}
