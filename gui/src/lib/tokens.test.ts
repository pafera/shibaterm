import { describe, expect, it } from 'vitest';
import fixture from '../../shared/format-tokens-fixture.json';
import {
  describeBudgetForecast,
  describeBudgetForecastShort,
  describeCacheSavings,
  describeRateLimits,
  describeCost,
  describeReprice,
  describeTokens,
  formatTokens,
  formatUsd,
  hasUsage,
  sharePercent,
} from './tokens';
import type { ModelSpend } from '../types';

const NO_COST_ESTIMATE = {
  usd: 0,
  unpriced_sessions: 0,
  unmeasured_sessions: 0,
  long_context_sessions: 0,
};

function modelSpend(overrides: Partial<ModelSpend>): ModelSpend {
  return {
    model: 'claude-opus-4-5',
    sessions: 1,
    usage: tokens(0, 0, 0),
    cost: NO_COST_ESTIMATE,
    cache_hit_rate: null,
    cache_savings_usd: null,
    ...overrides,
  };
}

const tokens = (input: number, output: number, cached: number, cache_write = 0) => ({
  input,
  output,
  cached,
  cache_write,
});

describe('hasUsage', () => {
  it('separates "nothing recorded" from a real zero-cost session', () => {
    // Both render as all-zero, and only the caller knows the difference — so
    // the UI omits the block entirely rather than claiming a session was free.
    expect(hasUsage(tokens(0, 0, 0))).toBe(false);
    expect(hasUsage(undefined)).toBe(false);
    expect(hasUsage(null)).toBe(false);
  });

  it('is true when any single bucket has been recorded', () => {
    expect(hasUsage(tokens(1, 0, 0))).toBe(true);
    expect(hasUsage(tokens(0, 1, 0))).toBe(true);
    expect(hasUsage(tokens(0, 0, 1))).toBe(true);
    // A session that only ever wrote to the cache still recorded something.
    expect(hasUsage(tokens(0, 0, 0, 1))).toBe(true);
  });
});

describe('formatTokens', () => {
  it('keeps small counts exact', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(847)).toBe('847');
    expect(formatTokens(999)).toBe('999');
  });

  it('abbreviates thousands and millions at a readable precision', () => {
    expect(formatTokens(1_000)).toBe('1.0k');
    expect(formatTokens(12_400)).toBe('12k');
    expect(formatTokens(999_499)).toBe('999k');
    expect(formatTokens(1_830_000)).toBe('1.83M');
    expect(formatTokens(24_500_000)).toBe('24.5M');
  });

  it('refuses to invent a figure for a nonsensical input', () => {
    expect(formatTokens(-1)).toBe('—');
    expect(formatTokens(Number.NaN)).toBe('—');
  });

  // One fixture, two readers, so the panel and the piped output cannot disagree about how many
  // tokens a month was. See `shared/format-tokens-fixture.json`.
  it('agrees with the CLI on every shared fixture case', () => {
    for (const [input, expected] of fixture.cases as [number, string][]) {
      expect(formatTokens(input), `formatTokens(${input})`).toBe(expected);
    }
  });
});

describe('formatUsd', () => {
  it('does not round a real sub-cent cost down to zero', () => {
    // A short session genuinely costs fractions of a cent. Rendering that as
    // "$0.00" is the same lie as showing an unrecorded session as free.
    expect(formatUsd(0.0004)).toBe('<$0.001');
    expect(formatUsd(0.0172)).toBe('$0.017');
  });

  it('scales precision with magnitude', () => {
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(3.5)).toBe('$3.50');
    expect(formatUsd(1234.4)).toBe('$1,234');
  });

  it('refuses a nonsensical input', () => {
    expect(formatUsd(-1)).toBe('—');
    expect(formatUsd(Number.NaN)).toBe('—');
  });
});

describe('describeCost', () => {
  it('says nothing when the table covered nothing at all', () => {
    expect(
      describeCost({
        usd: 0,
        unpriced_sessions: 0,
        unmeasured_sessions: 0,
        long_context_sessions: 0,
      }),
    ).toBeNull();
    expect(describeCost(undefined)).toBeNull();
  });

  it('marks the figure as an estimate and names what it is missing', () => {
    const described = describeCost({
      usd: 12.5,
      unpriced_sessions: 3,
      unmeasured_sessions: 0,
      long_context_sessions: 0,
    });
    expect(described?.value).toBe('~$12.50');
    expect(described?.caveat).toContain('3 sessions');
  });

  it('drops the caveat when every session in scope was priced', () => {
    expect(
      describeCost({
        usd: 12.5,
        unpriced_sessions: 0,
        unmeasured_sessions: 0,
        long_context_sessions: 0,
      })?.caveat,
    ).toBeNull();
  });

  it('still reports the gap when nothing at all could be priced', () => {
    // The case a single number cannot express: real tokens were spent, and the
    // price table knows none of the models. Reporting "$0.00" would be wrong in
    // the direction that matters.
    const described = describeCost({
      usd: 0,
      unpriced_sessions: 2,
      unmeasured_sessions: 0,
      long_context_sessions: 0,
    });
    expect(described?.value).toBe('no priced sessions');
    expect(described?.caveat).toContain('2 sessions');
  });

  it('makes the caveat singular for one session', () => {
    expect(
      describeCost({
        usd: 1,
        unpriced_sessions: 1,
        unmeasured_sessions: 0,
        long_context_sessions: 0,
      })?.caveat,
    ).toContain('1 session on');
  });

  it('names a session priced on an older model rate as priced, not missing', () => {
    // Priced, so never "no price set" — the caveat says the rate may be the
    // wrong generation's, which is the only signal a no-budget user sees.
    const described = describeCost({
      usd: 12,
      unpriced_sessions: 0,
      unmeasured_sessions: 0,
      long_context_sessions: 0,
      stale_priced_sessions: 2,
    });
    expect(described?.caveat).toContain("2 sessions priced on an older model's rate");
    expect(described?.caveat).not.toContain('no price set');
  });
});

describe('describeTokens', () => {
  it('keeps the billed buckets distinct', () => {
    // Each bucket bills at a different rate — cache reads at roughly a tenth of
    // fresh input, cache writes above it — so folding any pair together
    // misstates the cost.
    expect(describeTokens(tokens(12_400, 3_100, 1_830_000, 41_000))).toBe(
      '12k in · 3.1k out · 1.83M cached · 41k written',
    );
  });

  it('omits the cache-write segment when nothing was written', () => {
    // Codex reports no cache-write figure at all, and rows recorded before the
    // bucket existed have none either. "0 written" would read as "this session
    // wrote nothing" rather than "this tool does not say".
    expect(describeTokens(tokens(12_400, 3_100, 1_830_000))).toBe(
      '12k in · 3.1k out · 1.83M cached',
    );
  });
});

describe('sharePercent', () => {
  it('reads a part of a whole as whole percent', () => {
    expect(sharePercent(250, 1000)).toBe('25%');
    expect(sharePercent(1, 3)).toBe('33%');
  });

  /** A share cannot exceed what it is part of; anything above is rounding. */
  it('never reports more than all of it', () => {
    expect(sharePercent(1200, 1000)).toBe('100%');
  });

  it('has no opinion when there is nothing to divide', () => {
    expect(sharePercent(10, 0)).toBe('—');
    expect(sharePercent(0, 10)).toBe('—');
  });
});

describe('describeCacheSavings', () => {
  it('is null when the bucket has no input or cached tokens at all', () => {
    expect(describeCacheSavings(modelSpend({ cache_hit_rate: null }))).toBeNull();
  });

  it('reports the hit rate and net savings for a priced, cache-heavy model', () => {
    const described = describeCacheSavings(
      modelSpend({ cache_hit_rate: 0.9, cache_savings_usd: 3.25 }),
    );
    expect(described?.hitRate).toBe('90%');
    expect(described?.savings).toBe('$3.25 saved');
    expect(described?.negative).toBe(false);
  });

  it('names a net cost, not a negative saving, when writes outweigh reads', () => {
    const described = describeCacheSavings(
      modelSpend({ cache_hit_rate: 0.1, cache_savings_usd: -1.25 }),
    );
    expect(described?.negative).toBe(true);
    expect(described?.savings).toContain('net cost $1.25');
  });

  it('shows the hit rate alone when the model has no price row', () => {
    const described = describeCacheSavings(
      modelSpend({ cache_hit_rate: 0.5, cache_savings_usd: null }),
    );
    expect(described?.hitRate).toBe('50%');
    expect(described?.savings).toBeNull();
  });
});

describe('describeReprice', () => {
  it('renders a cheaper target with the minus sign', () => {
    expect(
      describeReprice({ current_usd: 12.4, reprice_usd: 3.1, delta_usd: -9.3 }, 'claude-haiku-4-6'),
    ).toBe('$12.40 → $3.10 at claude-haiku-4-6 (−$9.30)');
  });

  it('renders a pricier target with the plus sign', () => {
    expect(
      describeReprice({ current_usd: 1, reprice_usd: 4, delta_usd: 3 }, 'claude-opus-4-8'),
    ).toBe('$1.00 → $4.00 at claude-opus-4-8 (+$3.00)');
  });

  it('renders zero delta with no misleading sign', () => {
    expect(
      describeReprice({ current_usd: 2, reprice_usd: 2, delta_usd: 0 }, 'claude-sonnet-4-6'),
    ).toBe('$2.00 → $2.00 at claude-sonnet-4-6 (±$0.00)');
  });
});

describe('describeBudgetForecast', () => {
  it('says no budget is set', () => {
    expect(describeBudgetForecast({ kind: 'NoBudget' })).toBe('No monthly budget set.');
  });

  it('says the budget is already over, without a fabricated date', () => {
    expect(describeBudgetForecast({ kind: 'AlreadyOver' })).toBe(
      'Already over the monthly budget.',
    );
  });

  it('says there is not enough spend to project a crossing', () => {
    expect(describeBudgetForecast({ kind: 'NoBurn' })).toBe(
      'Not enough spend yet to project a crossing.',
    );
  });

  it('names the number of days and a projected date when it will cross', () => {
    const described = describeBudgetForecast({ kind: 'WillCross', days_from_now: 5 });
    expect(described).toContain('in 5 days');
    expect(described).toContain('around');
  });

  it('says "today" rather than "in 0 days"', () => {
    expect(describeBudgetForecast({ kind: 'WillCross', days_from_now: 0 })).toContain('today');
  });

  it('words a daily ceiling as daily, not as the monthly default', () => {
    // The same forecast describes either ceiling; calling a daily crossing
    // "monthly" is a plain lie about the meter it sits under.
    expect(describeBudgetForecast({ kind: 'NoBudget' }, 'daily')).toBe('No daily budget set.');
    expect(describeBudgetForecast({ kind: 'AlreadyOver' }, 'daily')).toBe(
      'Already over the daily budget.',
    );
    expect(describeBudgetForecast({ kind: 'WillCross', days_from_now: 3 }, 'daily')).toContain(
      'daily budget',
    );
  });
});

describe('describeBudgetForecastShort', () => {
  it('names the window and a projected date for a crossing', () => {
    expect(describeBudgetForecastShort({ kind: 'WillCross', days_from_now: 5 }, 'monthly')).toMatch(
      /^at this rate, monthly cap on /,
    );
    expect(describeBudgetForecastShort({ kind: 'WillCross', days_from_now: 2 }, 'daily')).toMatch(
      /^at this rate, daily cap on /,
    );
  });

  it('is null when there is no crossing to announce', () => {
    // The status bar has one line; a "no budget set" explanation is not it.
    expect(describeBudgetForecastShort({ kind: 'NoBudget' })).toBeNull();
    expect(describeBudgetForecastShort({ kind: 'NoBurn' })).toBeNull();
    expect(describeBudgetForecastShort({ kind: 'AlreadyOver' })).toBeNull();
  });
});

describe('describeRateLimits', () => {
  it('names both windows with their length and percent, and the soonest reset', () => {
    expect(
      describeRateLimits({
        primary: { used_percent: 4, window_minutes: 300, resets_at: 1776255257 },
        secondary: { used_percent: 1, window_minutes: 10080, resets_at: 1776855257 },
      }),
    ).toMatch(/^5h window 4% · weekly 1%, resets \d{2}:\d{2}$/);
  });

  it('omits a window Codex did not report, and the reset it does not have', () => {
    expect(
      describeRateLimits({
        primary: null,
        secondary: { used_percent: 1, window_minutes: 10080, resets_at: null },
      }),
    ).toBe('weekly 1%');
  });

  it('is null when neither window reported anything', () => {
    expect(describeRateLimits({ primary: null, secondary: null })).toBeNull();
  });

  it('shows the sooner of the two resets', () => {
    // The primary window resets first, so its clock is the one shown.
    const described = describeRateLimits({
      primary: { used_percent: 4, window_minutes: 300, resets_at: 1_000_000_000 },
      secondary: { used_percent: 1, window_minutes: 10080, resets_at: 2_000_000_000 },
    });
    const sooner = describeRateLimits({
      primary: { used_percent: 4, window_minutes: 300, resets_at: 1_000_000_000 },
      secondary: null,
    });
    expect(described).toContain(sooner?.split(', resets ')[1] ?? 'resets');
  });
});
