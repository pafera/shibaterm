import { create } from 'zustand';

/**
 * Per-pane history of OSC 52 clipboard writes.
 *
 * A session-allowed write leaves no trace beyond a transient toast, so a
 * program copying through OSC 52 is unnoticeable after the fact. This keeps a
 * summary per write — timestamp, byte size, first line — so the pane menu can
 * show what was copied and when.
 *
 * The payload itself is deliberately NOT stored. The summary is all the audit
 * needs, and keeping the copied text would turn a security log into a second
 * copy of whatever a program put on the clipboard.
 */

/**
 * Longest first line kept. A "first line" that is a whole pasted file would be
 * a second copy of the payload, which is exactly what this log refuses to keep.
 */
export const OSC52_FIRST_LINE_MAX_CHARS = 120;

/** Entries kept per pane. The log is for noticing, not archiving. */
export const OSC52_LOG_MAX_ENTRIES = 50;

export interface Osc52LogEntry {
  /** Milliseconds since epoch, formatted at the render site. */
  at: number;
  /** Payload size in bytes. */
  bytes: number;
  /** First line of the payload, capped; `''` for a payload with no newline-free head. */
  firstLine: string;
}

/**
 * Reduce an OSC 52 payload to the audit summary.
 *
 * Returns only size and the (capped) first line — never the payload. `now` is
 * a parameter so a test can pin the timestamp.
 */
export function summarizeOsc52Payload(text: string, now: number = Date.now()): Osc52LogEntry {
  const bytes = new TextEncoder().encode(text).byteLength;
  const firstLine = text.split('\n', 1)[0] ?? '';
  const firstLineCapped =
    firstLine.length > OSC52_FIRST_LINE_MAX_CHARS
      ? `${firstLine.slice(0, OSC52_FIRST_LINE_MAX_CHARS)}…`
      : firstLine;
  return { at: now, bytes, firstLine: firstLineCapped };
}

/** Prepend `entry`, keeping only the newest `OSC52_LOG_MAX_ENTRIES`. */
export function appendOsc52Entry(
  log: readonly Osc52LogEntry[],
  entry: Osc52LogEntry,
): Osc52LogEntry[] {
  return [entry, ...log].slice(0, OSC52_LOG_MAX_ENTRIES);
}

interface Osc52LogState {
  /** Newest-first entries per pane/tab id. */
  byPane: Record<number, Osc52LogEntry[]>;
  /** Record one clipboard write for a pane. */
  record: (tabId: number, entry: Osc52LogEntry) => void;
  /** Forget one pane's history. */
  clear: (tabId: number) => void;
}

/**
 * The log, held in its own store rather than the domain store: it is
 * per-pane, ephemeral, and nothing but the pane menu reads it.
 */
export const useOsc52Log = create<Osc52LogState>((set) => ({
  byPane: {},
  record: (tabId, entry) =>
    set((s) => ({
      byPane: { ...s.byPane, [tabId]: appendOsc52Entry(s.byPane[tabId] ?? [], entry) },
    })),
  clear: (tabId) => set((s) => ({ byPane: { ...s.byPane, [tabId]: [] } })),
}));
