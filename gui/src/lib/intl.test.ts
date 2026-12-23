import { describe, expect, it } from 'vitest';
import {
  AGO_SUFFIX,
  formatCurrencyUsd,
  formatDateTime,
  formatDecimal,
  formatDurationUnit,
  formatInteger,
  formatShortDayUtc,
} from './intl';

// These assertions read as though they pin English output, and in one sense
// they do — the suite runs under the runner's default locale. What they
// actually pin is that each helper *delegates* to `Intl` rather than building
// its string by hand: a regression to `'$' + n.toFixed(2)` passes the currency
// assertions below and fails `formats-as-Intl-would`, which compares against a
// formatter constructed on the spot.

describe('formatDecimal', () => {
  it('pads to exactly the requested precision', () => {
    // Both minimum and maximum, so a column of these does not rag.
    expect(formatDecimal(1, 1)).toBe('1.0');
    expect(formatDecimal(1.234, 2)).toBe('1.23');
  });

  it('formats as Intl would', () => {
    expect(formatDecimal(1234.5, 1)).toBe(
      new Intl.NumberFormat(undefined, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }).format(1234.5),
    );
  });
});

describe('formatInteger', () => {
  it('groups thousands the way the host locale does', () => {
    expect(formatInteger(1234)).toBe(
      new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(1234),
    );
  });
});

describe('formatCurrencyUsd', () => {
  it('names the currency rather than prefixing a symbol', () => {
    // The provider bills in USD — that is a fact about the price. Where the
    // symbol goes and which separators appear is the locale's decision, and
    // asserting against a live formatter is what proves we did not take it.
    expect(formatCurrencyUsd(3.5, 2)).toBe(
      new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(3.5),
    );
  });

  it('honours a sub-cent precision', () => {
    expect(formatCurrencyUsd(0.0172, 3)).toContain('0.017');
  });
});

describe('formatDurationUnit', () => {
  it('renders each unit in its narrow localised form', () => {
    for (const [value, unit] of [
      [59, 'second'],
      [1, 'minute'],
      [23, 'hour'],
      [4, 'day'],
    ] as const) {
      expect(formatDurationUnit(value, unit)).toBe(
        new Intl.NumberFormat(undefined, {
          style: 'unit',
          unit,
          unitDisplay: 'narrow',
        }).format(value),
      );
    }
  });
});

describe('date helpers', () => {
  it('renders a short day in UTC regardless of the host zone', () => {
    // The metrics week is bucketed in UTC; rendering the label in local time
    // would slide a bucket's name off the bucket for anyone west of Greenwich.
    const d = new Date('2026-07-27T23:30:00.000Z');
    expect(formatShortDayUtc(d)).toBe(
      new Intl.DateTimeFormat(undefined, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }).format(d),
    );
  });

  it('renders a full timestamp in local time', () => {
    const d = new Date('2026-07-27T12:00:00.000Z');
    expect(formatDateTime(d)).toBe(
      new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(d),
    );
  });
});

describe('caching', () => {
  it('returns identical output across repeated calls', () => {
    // The formatters are memoised because these run inside rows that re-render
    // on the monitor cadence. A cache that returned a stale or wrong-shaped
    // formatter would show up here first.
    expect(formatDecimal(2.5, 1)).toBe(formatDecimal(2.5, 1));
    expect(formatCurrencyUsd(2.5, 2)).toBe(formatCurrencyUsd(2.5, 2));
    expect(formatCurrencyUsd(2.5, 3)).not.toBe(formatCurrencyUsd(2.5, 2));
  });
});

describe('AGO_SUFFIX', () => {
  it('is the single site a translation would replace', () => {
    expect(AGO_SUFFIX).toBe('ago');
  });
});
