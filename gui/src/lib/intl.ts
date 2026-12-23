/**
 * Locale-aware formatting primitives. Every number, currency, unit, and date
 * the UI renders goes through here rather than a hardcoded `$`/`.`/unit
 * letter, so `Intl` owns locale conventions. The one surviving literal is
 * {@link AGO_SUFFIX}.
 *
 * Formatters are cached (construction is expensive relative to `format`,
 * and these run in list rows re-rendering every monitor tick), keyed by the
 * options that distinguish one, and never invalidated — locale can't change
 * without a reload.
 */

/** Resolved once. `undefined` asks the runtime for the host locale. */
const LOCALE: string | undefined = undefined;

const numberFormats = new Map<string, Intl.NumberFormat>();

function numberFormat(key: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  let cached = numberFormats.get(key);
  if (!cached) {
    cached = new Intl.NumberFormat(LOCALE, options);
    numberFormats.set(key, cached);
  }
  return cached;
}

/**
 * A plain number with exactly `fractionDigits` digits after the separator
 * (min and max both set, so `1` renders `1.0`) — fixed width so a column of
 * abbreviated counts doesn't rag.
 */
export function formatDecimal(value: number, fractionDigits: number): string {
  return numberFormat(`d${fractionDigits}`, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

/** A grouped integer: `1,234` / `1.234` / `1 234`, per the host locale. */
export function formatInteger(value: number): string {
  return numberFormat('i', { maximumFractionDigits: 0 }).format(value);
}

/**
 * A USD amount with an exact number of fraction digits. USD because that's
 * what providers bill in — a fact about the price, not a locale preference —
 * but presentation (symbol form/position, separators) is the locale's to
 * decide, hence `style: 'currency'` rather than a hardcoded `$` prefix.
 */
export function formatCurrencyUsd(value: number, fractionDigits: number): string {
  return numberFormat(`c${fractionDigits}`, {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(value);
}

/** The time units {@link formatDurationUnit} accepts. */
export type DurationUnit = 'second' | 'minute' | 'hour' | 'day';

/**
 * One duration component in its narrowest localised form: `59s`, `1m`, `23h`,
 * `4d` in English; `3 Min.` in German. `unitDisplay: 'narrow'` rather than a
 * concatenated letter, since abbreviation, spacing, and position are all
 * locale data `Intl` already holds.
 */
export function formatDurationUnit(value: number, unit: DurationUnit): string {
  return numberFormat(`u${unit}`, { style: 'unit', unit, unitDisplay: 'narrow' }).format(value);
}

/**
 * The "N ago" wrapper, and the one string here a translation file would
 * have to replace. `Intl.RelativeTimeFormat` doesn't fit — it formats
 * exactly one unit, but relative times here carry two ("2h 5m ago") since
 * one alone reads as falsely precise. Units come from
 * {@link formatDurationUnit}; only the suffix is left over.
 */
export const AGO_SUFFIX = 'ago';

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

function dateTimeFormat(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let cached = dateTimeFormats.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(LOCALE, options);
    dateTimeFormats.set(key, cached);
  }
  return cached;
}

/** A short calendar day (`Jul 27`) in UTC — see `metrics.ts` for why UTC. */
export function formatShortDayUtc(date: Date): string {
  return dateTimeFormat('shortDayUtc', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * A short calendar day (`Jul 27`) in the host's **local** zone. Used to label
 * a projected date against a budget window that itself resets at local
 * midnight — a UTC rendering of a local deadline can name the wrong day.
 */
export function formatShortLocalDay(date: Date): string {
  return dateTimeFormat('shortDayLocal', { month: 'short', day: 'numeric' }).format(date);
}

/**
 * A local clock time (`14:32`) for a timestamp the user acts on. 24-hour, not
 * the locale's AM/PM default: a reset time reads as a deadline, and the
 * unambiguous form is the one to print beside a percent.
 */
export function formatClockLocal(date: Date): string {
  return dateTimeFormat('clockLocal', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

/** A full local date and time, for a timestamp the user is asked to recognise. */
export function formatDateTime(date: Date): string {
  return dateTimeFormat('dateTime', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}
