import { describe, it, expect } from 'vitest';
import {
  degradedBannerBody,
  isDegraded,
  monitorDeadBannerBody,
  staleThresholdMs,
} from './heartbeat';

const MULTIPLE = 3;
const FALLBACK = 30_000;

describe('staleThresholdMs', () => {
  it('derives the threshold from the cadence the backend reported', () => {
    expect(staleThresholdMs(2_000, MULTIPLE, FALLBACK)).toBe(6_000);
  });

  // The regression this exists for: MONITOR_TICK_IDLE_SECS is 10s and the old
  // fixed threshold was also 10s, so an idle backgrounded app declared its own
  // healthy monitor dead on the slightest jitter.
  it('leaves real margin over the 10s idle cadence', () => {
    expect(staleThresholdMs(10_000, MULTIPLE, FALLBACK)).toBe(30_000);
  });

  it('falls back when the payload carries no cadence (older backend, or no beat yet)', () => {
    expect(staleThresholdMs(undefined, MULTIPLE, FALLBACK)).toBe(FALLBACK);
  });

  it.each([0, -1, NaN, Infinity])('falls back on a nonsensical cadence: %s', (cadence) => {
    expect(staleThresholdMs(cadence, MULTIPLE, FALLBACK)).toBe(FALLBACK);
  });

  it('never returns a threshold within one second of the cadence', () => {
    // A multiple of 1 would otherwise reintroduce the zero-margin bug.
    expect(staleThresholdMs(2_000, 1, FALLBACK)).toBe(3_000);
  });
});

describe('isDegraded', () => {
  it('stays quiet through transient failures', () => {
    expect(isDegraded(0, 5)).toBe(false);
    expect(isDegraded(1, 5)).toBe(false);
    expect(isDegraded(4, 5)).toBe(false);
  });

  it('fires once failures are sustained', () => {
    expect(isDegraded(5, 5)).toBe(true);
    expect(isDegraded(50, 5)).toBe(true);
  });

  it('treats a missing count as healthy', () => {
    expect(isDegraded(undefined, 5)).toBe(false);
  });
});

describe('degradedBannerBody', () => {
  it('names the underlying error when the backend reported one', () => {
    expect(degradedBannerBody(7, 'unable to open database file')).toBe(
      'Session tracking has failed 7 times in a row. Last error: unable to open database file',
    );
  });

  it('omits the reason clause when there is no error text', () => {
    expect(degradedBannerBody(5, null)).toBe('Session tracking has failed 5 times in a row.');
    expect(degradedBannerBody(5, '   ')).toBe('Session tracking has failed 5 times in a row.');
    expect(degradedBannerBody(5, undefined)).toBe('Session tracking has failed 5 times in a row.');
  });
});

describe('monitorDeadBannerBody', () => {
  it('names the restarts that were attempted and the panic that ended them', () => {
    const body = monitorDeadBannerBody(5, 'monitor tick panicked: index out of bounds');
    expect(body).toContain('did not recover after 5 restarts');
    expect(body).toContain('Last error: monitor tick panicked: index out of bounds');
  });

  it('says plainly that this one does not clear itself', () => {
    // The stale and degraded banners both describe conditions that can recover
    // on their own; a user who has learned to wait those out has to be told
    // that waiting is not the move here.
    expect(monitorDeadBannerBody(3, null)).toContain('Restart the app');
  });

  it('reassures that the sessions themselves are unaffected', () => {
    // The monitor observes sessions; losing it costs tracking, not work.
    expect(monitorDeadBannerBody(3, null)).toContain('your sessions keep running');
  });

  it('singularises a lone restart', () => {
    expect(monitorDeadBannerBody(1, null)).toContain('after 1 restart.');
  });

  it('degrades to a countless phrasing when the payload carries no detail', () => {
    expect(monitorDeadBannerBody(undefined, undefined)).toContain('could not be restarted');
    expect(monitorDeadBannerBody(0, '  ')).toContain('could not be restarted');
  });
});
