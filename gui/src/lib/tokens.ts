import type {
  BillingMode,
  BudgetForecast,
  CostEstimate,
  ModelSpend,
  RateLimits,
  RepricedEstimate,
  Session,
  TokenTotals,
} from '../types';
import { formatClockLocal, formatCurrencyUsd, formatInteger, formatShortLocalDay } from './intl';

/**
 * Formatting for token counts and cost estimates. The rule throughout: a zero
 * meaning "we recorded nothing" must never render as a zero meaning "this was
 * free" — bare shells, Copilot, and pre-accounting sessions all report
 * all-zero totals, and a confident "0 tokens · $0.00" is worse than nothing.
 */

/**
 * A session's four flat token columns as the grouped value callers want. Flat
 * on `Session` for a reason unrelated to usage (see `types.ts`), so every
 * consumer goes through here rather than repeating the reassembly.
 */
export function sessionUsage(session: Session): TokenTotals {
  return {
    input: session.input_tokens,
    output: session.output_tokens,
    cached: session.cached_tokens,
    cache_write: session.cache_write_tokens,
    // The flat columns are the 5-minute cache-write product.
    cache_write_1h: 0,
  };
}

/** True when nothing at all has been recorded. */
export function hasUsage(usage: TokenTotals | undefined | null): boolean {
  if (!usage) return false;
  return (
    usage.input > 0 ||
    usage.output > 0 ||
    usage.cached > 0 ||
    usage.cache_write > 0 ||
    (usage.cache_write_1h ?? 0) > 0
  );
}

export function totalTokens(usage: TokenTotals): number {
  return (
    usage.input + usage.output + usage.cached + usage.cache_write + (usage.cache_write_1h ?? 0)
  );
}

/**
 * `part` as a percentage of `whole`, for a share the caller already knows is
 * a share — subagent tokens inside a session's total.
 *
 * Whole percent: the figure answers "roughly how much of this", and a
 * decimal place would imply the split is measured more finely than a
 * two-second monitor tick can attribute it. A part at or above the whole
 * reads `100%` rather than more, since a share cannot exceed what it is part
 * of and a larger number would only be a rounding artefact showing through.
 */
export function sharePercent(part: number, whole: number): string {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0 || part <= 0) return '—';
  return `${formatInteger(Math.min(100, Math.round((part / whole) * 100)))}%`;
}

/**
 * Compact token count: `847`, `12.4k`, `1.83M`, `25.8B`. Three
 * significant-ish digits at every scale — cache-read counts run into the
 * millions within a single long session and the billions across a month, and
 * a raw grouped integer at those sizes reads as a phone number.
 *
 * The tiers keep going past a million for that reason: a formatter that stops at M renders a
 * month of cache reads as `25,772.9M`, which is a number nobody can read at a glance.
 * `shared/format-tokens-fixture.json` is the table both are tested against.
 */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1_000) return String(Math.round(n));
  if (n < 1_000_000) {
    const k = n / 1_000;
    return k < 10 ? `${k.toFixed(1)}k` : `${Math.round(k)}k`;
  }
  for (const [limit, suffix] of [
    [1e9, 'M'],
    [1e12, 'B'],
    [1e15, 'T'],
  ] as const) {
    if (n < limit) {
      const scaled = n / (limit / 1_000);
      return scaled < 10 ? `${scaled.toFixed(2)}${suffix}` : `${scaled.toFixed(1)}${suffix}`;
    }
  }
  return `${(n / 1e12).toFixed(1)}T`;
}

/**
 * USD with a precision that matches the magnitude. Sub-cent amounts get three
 * decimals rather than rounding to `$0.00`: rounding a genuinely-fractional
 * cost to zero is the same lie as showing an unrecorded session as free.
 */
export function formatUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd < 0) return '—';
  if (usd === 0) return formatCurrencyUsd(0, 2);
  // Below a tenth of a cent no figure survives rounding, so this says "under"
  // the smallest printable amount instead of naming one it can't support.
  if (usd < 0.001) return `<${formatCurrencyUsd(0.001, 3)}`;
  if (usd < 1) return formatCurrencyUsd(usd, 3);
  if (usd < 100) return formatCurrencyUsd(usd, 2);
  return formatCurrencyUsd(usd, 0);
}

/**
 * What a dollar figure produced from the price table may be called. "Cost" is a claim about
 * the reader's bank account and must not be made for someone on a flat-fee plan, whose
 * marginal cost is zero. Panel and export must agree.
 */
export function costLabel(mode: BillingMode): string {
  return mode === 'subscription' ? 'API-equivalent' : 'Cost';
}

/**
 * The cost line, or `null` when there is nothing honest to say. Returns both
 * halves separately so the caller can style the caveat as a caveat. `null`
 * means the price table covered nothing in scope — tokens are still worth
 * showing, the money is not.
 */
export function describeCost(
  cost: CostEstimate | undefined | null,
  mode: BillingMode = 'api',
): {
  value: string;
  caveat: string | null;
  /**
   * What to call the number: `'Cost'` under API billing (real money);
   * `'API-equivalent'` under subscription (list-price equivalent). Returned
   * rather than left to the caller so readouts can't label the figure differently.
   */
  label: string;
} | null {
  if (!cost) return null;
  const priced = cost.usd > 0;
  if (!priced && cost.unpriced_sessions === 0) return null;
  // Both caveats, joined: they're different admissions, and a reader told only
  // one assumes the other didn't apply. `long_context_sessions` is worded as a
  // rate, not an omission — those sessions are counted, just at the standard rate.
  const caveats: string[] = [];
  if (cost.unpriced_sessions > 0) {
    caveats.push(
      `${cost.unpriced_sessions} session${cost.unpriced_sessions === 1 ? '' : 's'} on a model with no price set`,
    );
  }
  if (cost.long_context_sessions > 0) {
    caveats.push(
      `${cost.long_context_sessions} long-context session${cost.long_context_sessions === 1 ? '' : 's'} charged at the standard rate`,
    );
  }
  // Counted in `usd`, so not an omission — but priced on a row older than the
  // model named, so the rate may be the wrong generation's.
  const stale = cost.stale_priced_sessions ?? 0;
  if (stale > 0) {
    caveats.push(`${stale} session${stale === 1 ? '' : 's'} priced on an older model's rate`);
  }
  return {
    value: priced ? `~${formatUsd(cost.usd)}` : 'no priced sessions',
    caveat: caveats.length > 0 ? caveats.join('; ') : null,
    label: costLabel(mode),
  };
}

/**
 * Which window a ceiling resets on. Drives the forecast's wording: the same
 * `BudgetForecast` describes a *daily* or a *monthly* ceiling, and calling a
 * daily crossing "monthly" (or vice versa) is a plain lie about the meter the
 * line sits under.
 */
export type BudgetWindow = 'daily' | 'monthly';

/**
 * The forecast line under a meter: when the ceiling is projected to be crossed, or why no date
 * is shown. `NoBurn`/`AlreadyOver` never get a fabricated date.
 *
 * `window` names which ceiling this is; the date is rendered in local time
 * because the windows themselves reset at local midnight.
 */
export function describeBudgetForecast(
  forecast: BudgetForecast,
  window: BudgetWindow = 'monthly',
): string {
  const noun = window === 'daily' ? 'daily' : 'monthly';
  switch (forecast.kind) {
    case 'NoBudget':
      return `No ${noun} budget set.`;
    case 'AlreadyOver':
      return `Already over the ${noun} budget.`;
    case 'NoBurn':
      return 'Not enough spend yet to project a crossing.';
    case 'WillCross': {
      const date = new Date(Date.now() + forecast.days_from_now * 86_400_000);
      const days = forecast.days_from_now;
      const inDays = days === 0 ? 'today' : `in ${days} day${days === 1 ? '' : 's'}`;
      return `On track to cross the ${noun} budget ${inDays} (around ${formatShortLocalDay(date)}).`;
    }
  }
}

/**
 * The status-bar form of the same forecast: a terse "at this rate…" phrase
 * when a crossing is projected, `null` otherwise (the compact meter has one
 * line and no room for a "no budget" explanation). The full sentence belongs
 * in the element's `title`.
 */
export function describeBudgetForecastShort(
  forecast: BudgetForecast,
  window: BudgetWindow = 'monthly',
): string | null {
  if (forecast.kind !== 'WillCross') return null;
  const noun = window === 'daily' ? 'daily' : 'monthly';
  const date = new Date(Date.now() + forecast.days_from_now * 86_400_000);
  return `at this rate, ${noun} cap on ${formatShortLocalDay(date)}`;
}

/** A window's length as a short label: `5h`, `7d`, `90m`. */
function describeWindowLength(minutes: number): string | null {
  if (minutes <= 0) return null;
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

/**
 * The Codex plan rate-limit line: `5h window 4% · weekly 1%, resets 14:32`.
 *
 * A subscriber has no dollar meter — this is the number they budget against.
 * The reset time shown is the *soonest* of the two windows', in the user's
 * local clock. `null` when neither window reported anything, so the caller
 * renders nothing rather than an empty meter.
 */
export function describeRateLimits(limits: RateLimits): string | null {
  const parts: string[] = [];
  if (limits.primary) {
    const label = describeWindowLength(limits.primary.window_minutes) ?? 'primary';
    parts.push(`${label} window ${Math.round(limits.primary.used_percent)}%`);
  }
  if (limits.secondary) {
    const length = describeWindowLength(limits.secondary.window_minutes);
    const noun = limits.secondary.window_minutes >= 1440 ? 'weekly' : `${length ?? ''} window`;
    parts.push(`${noun} ${Math.round(limits.secondary.used_percent)}%`);
  }
  if (parts.length === 0) return null;
  const reset = soonestReset(limits);
  const resetText = reset !== null ? `, resets ${formatClockLocal(new Date(reset * 1000))}` : '';
  return `${parts.join(' · ')}${resetText}`;
}

/** The earliest of the two windows' reset timestamps, or `null` when neither has one. */
function soonestReset(limits: RateLimits): number | null {
  const candidates = [limits.primary?.resets_at, limits.secondary?.resets_at].filter(
    (v): v is number => typeof v === 'number',
  );
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/**
 * The cache line for one model's by-model row: hit rate plus net dollars
 * saved. `null` when the bucket has no input or cached tokens at all — the
 * ratio [`ModelSpend.cache_hit_rate`] is undefined, not zero, so there is
 * nothing honest to draw next to the cost bar.
 *
 * `savings` is `null` when the model has no price row: the hit rate is still
 * a token ratio (needs no price), but a dollar figure would claim a rate
 * that was never set. The caller shows the hit rate alone plus a note that
 * the model is unpriced.
 */
export function describeCacheSavings(
  model: ModelSpend,
): { hitRate: string; savings: string | null; negative: boolean } | null {
  if (model.cache_hit_rate === null) return null;
  const hitRate = `${Math.round(model.cache_hit_rate * 100)}%`;
  if (model.cache_savings_usd === null) return { hitRate, savings: null, negative: false };
  const negative = model.cache_savings_usd < 0;
  const savings = negative
    ? `net cost ${formatUsd(-model.cache_savings_usd)} (cache writes outweighed the reads they saved)`
    : `${formatUsd(model.cache_savings_usd)} saved`;
  return { hitRate, savings, negative };
}

/**
 * `12.4k in · 3.1k out · 1.83M cached · 41k written`, for a tooltip or a
 * detail row. The cache-write segment is omitted when zero, not shown as
 * `0 written` — Codex and pre-bucket sessions report none, and a zero there
 * would read as "wrote nothing" rather than "tool doesn't say" (the same
 * distinction `hasUsage` preserves one level up).
 */
export function describeTokens(usage: TokenTotals): string {
  const parts = [
    `${formatTokens(usage.input)} in`,
    `${formatTokens(usage.output)} out`,
    `${formatTokens(usage.cached)} cached`,
  ];
  // Both cache-write products, one segment: the reader is asking how much was
  // written, and which TTL it was written with is a pricing detail, not a
  // second quantity.
  const written = usage.cache_write + (usage.cache_write_1h ?? 0);
  if (written > 0) parts.push(`${formatTokens(written)} written`);
  return parts.join(' · ');
}

/**
 * The "what if?" line for a repriced window: `$12.40 → $3.10 at
 * claude-haiku-4-6 (−$9.30)`. Sign is spelled out (`−`/`+`) rather than left
 * to the number, since a delta of exactly $0 renders with no sign either way.
 */
export function describeReprice(estimate: RepricedEstimate, targetModel: string): string {
  const sign = estimate.delta_usd < 0 ? '−' : estimate.delta_usd > 0 ? '+' : '±';
  return `${formatUsd(estimate.current_usd)} → ${formatUsd(estimate.reprice_usd)} at ${targetModel} (${sign}${formatUsd(Math.abs(estimate.delta_usd))})`;
}
