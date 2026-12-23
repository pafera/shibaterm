import { describe, it, expect, beforeEach } from 'vitest';
import {
  OSC52_FIRST_LINE_MAX_CHARS,
  OSC52_LOG_MAX_ENTRIES,
  appendOsc52Entry,
  summarizeOsc52Payload,
  useOsc52Log,
  type Osc52LogEntry,
} from './osc52Log';

describe('summarizeOsc52Payload', () => {
  it('keeps the size and first line, never the payload', () => {
    const entry = summarizeOsc52Payload('first line\nsecond line', 1000);
    expect(entry.at).toBe(1000);
    expect(entry.firstLine).toBe('first line');
    expect(entry.bytes).toBe(new TextEncoder().encode('first line\nsecond line').byteLength);
    // The rest of the payload is gone — the log is not a second copy of it.
    expect(JSON.stringify(entry)).not.toContain('second line');
  });

  it('caps a long first line rather than storing a whole file', () => {
    const long = 'a'.repeat(OSC52_FIRST_LINE_MAX_CHARS + 50);
    const entry = summarizeOsc52Payload(long);
    expect(entry.firstLine.endsWith('…')).toBe(true);
    expect(entry.firstLine.length).toBe(OSC52_FIRST_LINE_MAX_CHARS + 1);
  });

  it('counts bytes, not characters', () => {
    const entry = summarizeOsc52Payload('é'); // two UTF-8 bytes
    expect(entry.bytes).toBe(2);
  });
});

describe('appendOsc52Entry', () => {
  it('prepends and caps the log', () => {
    let log: Osc52LogEntry[] = [];
    for (let i = 0; i < OSC52_LOG_MAX_ENTRIES + 5; i++) {
      log = appendOsc52Entry(log, { at: i, bytes: 1, firstLine: `e${i}` });
    }
    expect(log.length).toBe(OSC52_LOG_MAX_ENTRIES);
    expect(log[0].firstLine).toBe(`e${OSC52_LOG_MAX_ENTRIES + 4}`);
  });
});

describe('useOsc52Log', () => {
  beforeEach(() => useOsc52Log.setState({ byPane: {} }));

  it('records per pane and clears one pane without touching another', () => {
    useOsc52Log.getState().record(1, { at: 1, bytes: 3, firstLine: 'x' });
    useOsc52Log.getState().record(2, { at: 2, bytes: 4, firstLine: 'y' });
    expect(useOsc52Log.getState().byPane[1]).toHaveLength(1);
    expect(useOsc52Log.getState().byPane[2]).toHaveLength(1);

    useOsc52Log.getState().clear(1);
    expect(useOsc52Log.getState().byPane[1]).toHaveLength(0);
    expect(useOsc52Log.getState().byPane[2]).toHaveLength(1);
  });
});
