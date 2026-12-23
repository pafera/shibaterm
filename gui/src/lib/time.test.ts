import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { timeAgo } from './time';

const NOW = new Date('2026-07-27T12:00:00.000Z');

function ago(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1000).toISOString();
}

describe('timeAgo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports seconds under a minute', () => {
    expect(timeAgo(ago(0))).toBe('0s ago');
    expect(timeAgo(ago(59))).toBe('59s ago');
  });

  it('reports minutes and seconds under an hour', () => {
    expect(timeAgo(ago(60))).toBe('1m 0s ago');
    expect(timeAgo(ago(3599))).toBe('59m 59s ago');
  });

  it('reports hours and minutes under a day', () => {
    expect(timeAgo(ago(3600))).toBe('1h 0m ago');
    expect(timeAgo(ago(86399))).toBe('23h 59m ago');
  });

  it('reports days and hours beyond a day', () => {
    expect(timeAgo(ago(86400))).toBe('1d 0h ago');
    expect(timeAgo(ago(86400 * 4 + 3600 * 5))).toBe('4d 5h ago');
  });
});
