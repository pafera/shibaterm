import { describe, it, expect } from 'vitest';
import { redactionWarning } from './redactionNotice';

const report = (redacted: number, suspected: number) => ({ redacted, suspected });

describe('redactionWarning', () => {
  it('says nothing when there is nothing to disclose', () => {
    // The load-bearing case. A prompt on every export is one people learn to
    // dismiss, and the export that needed a second look goes with it.
    expect(redactionWarning(report(0, 0))).toBeNull();
  });

  it('reports what will be removed', () => {
    const text = redactionWarning(report(3, 0)) ?? '';
    expect(text).toContain('3 values');
    expect(text).toContain('[redacted]');
  });

  it('leads the actionable half with an instruction, not a statistic', () => {
    // `suspected` describes what is still in the file, so it has to end in
    // something the reader can do.
    const text = redactionWarning(report(0, 2)) ?? '';
    expect(text).toContain('2 other values');
    expect(text).toContain('exported as-is');
    expect(text).toContain('Read the file before sharing it');
  });

  it('reports both kinds when both apply', () => {
    // Showing only one tells the reader the other did not happen.
    const text = redactionWarning(report(1, 1)) ?? '';
    expect(text).toContain('1 value matching');
    expect(text).toContain('1 other value');
  });

  it('agrees its verbs with the counts', () => {
    expect(redactionWarning(report(1, 0))).toContain('1 value matching');
    expect(redactionWarning(report(2, 0))).toContain('2 values matching');
    expect(redactionWarning(report(0, 1))).toContain('1 other value look');
    expect(redactionWarning(report(0, 2))).toContain('2 other values look');
  });

  it('always ends by asking', () => {
    expect(redactionWarning(report(1, 0))?.endsWith('Export anyway?')).toBe(true);
  });
});
