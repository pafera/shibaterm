import {
  describeBudgetForecast,
  describeBudgetForecastShort,
  formatUsd,
  type BudgetWindow,
} from '../lib/tokens';
import type { BudgetMeter as BudgetMeterData } from '../types';
import styles from './BudgetMeter.module.css';

/**
 * Spend against a ceiling, as one line.
 *
 * The bar is capped at 100% but the *figure* is not: past the ceiling it
 * keeps counting, since "how far over am I" is the question at that point
 * and a pinned bar answers it with nothing.
 */

/** Fraction of the ceiling past which the meter reads as a warning. */
const WARN_AT = 0.8;

/** What each window is called in the readout. Derived from the window itself,
 *  never passed in separately, so the label and the forecast can't disagree
 *  about which ceiling is on screen. */
const WINDOW_LABEL: Record<BudgetWindow, string> = {
  daily: 'Today',
  monthly: 'This month',
};

export default function BudgetMeter({
  meter,
  window,
  compact = false,
}: {
  meter: BudgetMeterData;
  /** Which ceiling this is — decides the label and the forecast's wording. */
  window: BudgetWindow;
  /** Status-bar form: the bar, the figure, and a terse forecast; no caveat line. */
  compact?: boolean;
}) {
  const label = WINDOW_LABEL[window];
  const fraction = meter.limit_usd > 0 ? meter.spent_usd / meter.limit_usd : 0;
  const state = fraction >= 1 ? 'over' : fraction >= WARN_AT ? 'warn' : 'ok';
  const percent = Math.round(fraction * 100);
  const shortForecast = describeBudgetForecastShort(meter.forecast, window);

  return (
    <span
      className={compact ? styles.compact : styles.meter}
      data-state={state}
      // One accessible string, not three separate nodes; the bar is
      // decorative.
      aria-label={`${label} budget: ${formatUsd(meter.spent_usd)} of ${formatUsd(
        meter.limit_usd,
      )}, ${percent}%`}
    >
      <span className={styles.label} aria-hidden="true">
        {label}
      </span>
      <span className={styles.track} aria-hidden="true">
        <span className={styles.fill} style={{ width: `${Math.min(100, percent)}%` }} />
      </span>
      <span className={styles.figure} aria-hidden="true">
        {formatUsd(meter.spent_usd)} / {formatUsd(meter.limit_usd)}
      </span>
      {/* Caveat travels with the number, as elsewhere: silently omitting
          unpriced sessions would read as a knowable "40%" when it isn't. */}
      {!compact && meter.unpriced_sessions > 0 && (
        <span className={styles.caveat}>
          {meter.unpriced_sessions} session{meter.unpriced_sessions === 1 ? '' : 's'} in this window
          used a model with no published rate, so the real figure is higher.
        </span>
      )}
      {!compact && (
        <span className={styles.caveat}>{describeBudgetForecast(meter.forecast, window)}</span>
      )}
      {/* Status-bar form: the projection has to fit on the one line, so the
          terse phrase carries it and the full sentence lives in the tooltip. */}
      {compact && shortForecast && (
        <span
          className={styles.compactForecast}
          title={describeBudgetForecast(meter.forecast, window)}
        >
          {shortForecast}
        </span>
      )}
    </span>
  );
}
