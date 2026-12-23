import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { formatError } from '../../lib/errors';
import { fetchPublishedPricing } from '../../lib/pricingCheck';
import { formatTokens } from '../../lib/tokens';
import { Helper, SectionHeader } from './controls';
import styles from '../SettingsPanel.module.css';

interface UnpricedModel {
  model: string;
  sessions: number;
  total_tokens: number;
}

/** `cached` and `cache_write` derive from `input` when omitted. */
interface ModelPrice {
  input: number;
  output: number;
  /** Omitted to accept the derived tenth-of-input default. */
  cached?: number;
  /** Omitted to accept the derived 1.25x-input default. */
  cache_write?: number;
}

interface ResolvedPrice {
  input: number;
  output: number;
  cached: number;
  cache_write: number;
}

interface PriceOverride {
  prefix: string;
  price: ResolvedPrice;
}

interface PricingGaps {
  unpriced: UnpricedModel[];
  /**
   * Models with recorded usage that resolve to a price row *older* than the id
   * names — priced, but possibly at the wrong generation's rate. Disjoint from
   * `unpriced`.
   */
  stale: UnpricedModel[];
  overrides: PriceOverride[];
}

interface PriceDifference {
  name: string;
  prefix: string;
  field: string;
  ours: number;
  theirs: number;
}

interface PublishedPricingCheck {
  published_rows: number;
  compared: number;
  differences: PriceDifference[];
  unpriced: string[];
  missing_tiers: string[];
}

const FIELDS = ['input', 'output', 'cached', 'cache_write'] as const;
type Field = (typeof FIELDS)[number];
type Draft = Record<Field, string>;

// `cached`/`cache_write` excluded: blank there means "use the default", a valid answer, not an unanswered field.
const REQUIRED_FIELDS = ['input', 'output'] as const;

const EMPTY_DRAFT: Draft = { input: '', output: '', cached: '', cache_write: '' };

/**
 * Settings → Pricing: name a rate for models this install has spent tokens on
 * but cannot price. Price table ships incomplete on purpose (a guessed rate is
 * a wrong number with false confidence); an unpriced model also can't trigger
 * a budget, so its spending ceiling silently never fires.
 *
 * Deliberately not a price fetch for the rates themselves — no network
 * dependency for a number the user already knows. The one thing they cannot
 * see from here is whether the *published* rates have moved, so that is the
 * one thing fetched, and only when they press the button. The overrides list
 * (rates already set) matters because a mistyped rate otherwise becomes
 * unreachable once it leaves the unpriced list.
 */
export default function PricingSettings() {
  const [gaps, setGaps] = useState<PricingGaps>({ unpriced: [], stale: [], overrides: [] });
  const [error, setError] = useState<string | null>(null);
  // Which key is expanded into its three rate fields. One at a time: these are
  // a queue of things to fix, not a form to fill in.
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  // The last published-rate check, or null before one has run. Apart from
  // `gaps`: that is what this app knows it cannot price, this is what the
  // provider says the rates are.
  const [check, setCheck] = useState<PublishedPricingCheck | null>(null);
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setGaps(await invoke<PricingGaps>('get_pricing_gaps'));
      setError(null);
    } catch (e) {
      setError(formatError(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const checkPublished = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      const markdown = await fetchPublishedPricing(AbortSignal.timeout(15_000));
      setCheck(
        await invoke<PublishedPricingCheck>('check_pricing_against_published', { markdown }),
      );
    } catch (e) {
      setCheck(null);
      setError(formatError(e));
    } finally {
      setChecking(false);
    }
  }, []);

  const save = useCallback(
    async (prefix: string) => {
      // `cached` and `cache_write` omitted when blank, not sent as 0:
      // `Number('')` is 0, which would silently price every cache read — or
      // every cache write — at nothing.
      const cachedBlank = draft.cached.trim() === '';
      const cacheWriteBlank = draft.cache_write.trim() === '';
      const price: ModelPrice = {
        input: Number(draft.input),
        output: Number(draft.output),
        ...(cachedBlank ? {} : { cached: Number(draft.cached) }),
        ...(cacheWriteBlank ? {} : { cache_write: Number(draft.cache_write) }),
      };
      // Checked here too, so a typo is a message beside the field, not a round trip.
      if (REQUIRED_FIELDS.some((f) => draft[f].trim() === '')) {
        setError('Fill in the input and output rates. Use 0 for a model that bills nothing.');
        return;
      }
      const stated = REQUIRED_FIELDS.map((f) => price[f]).concat(
        cachedBlank ? [] : [price.cached!],
        cacheWriteBlank ? [] : [price.cache_write!],
      );
      if (!stated.every((v) => Number.isFinite(v) && v >= 0)) {
        setError('Rates must be numbers of dollars, zero or more.');
        return;
      }
      try {
        // Model id verbatim as key; stored as a prefix, so it also covers dated variants.
        await invoke('set_model_price', { prefix, price });
        setEditing(null);
        setError(null);
        await refresh();
      } catch (e) {
        setError(formatError(e));
      }
    },
    [draft, refresh],
  );

  const remove = useCallback(
    async (prefix: string) => {
      try {
        await invoke('clear_model_price', { prefix });
        setEditing(null);
        setError(null);
        await refresh();
      } catch (e) {
        setError(formatError(e));
      }
    },
    [refresh],
  );

  const beginEdit = useCallback((prefix: string, from: ResolvedPrice | null) => {
    setEditing(prefix);
    // Blank for a new row, not a neighbour's number — a wrong-but-confident suggestion is what this avoids.
    setDraft(
      from === null
        ? EMPTY_DRAFT
        : {
            input: String(from.input),
            output: String(from.output),
            cached: String(from.cached),
            cache_write: String(from.cache_write),
          },
    );
    setError(null);
  }, []);

  const fields = (prefix: string) => (
    <div className={styles.unpricedFields}>
      {FIELDS.map((field) => (
        <label key={field} className={styles.unpricedField}>
          <span>{field}</span>
          <input
            className={styles.input}
            inputMode="decimal"
            value={draft[field]}
            placeholder={
              field === 'cached'
                ? 'auto (input ÷ 10)'
                : field === 'cache_write'
                  ? 'auto (input × 1.25)'
                  : '0.00'
            }
            onChange={(e) => setDraft((d) => ({ ...d, [field]: e.target.value }))}
          />
        </label>
      ))}
      <div className={styles.buttonRowTight}>
        <button type="button" className={styles.compactButton} onClick={() => void save(prefix)}>
          Save
        </button>
        <button type="button" className={styles.compactButton} onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <>
      <SectionHeader title="PRICING" />
      <Helper tight>
        Rates are US dollars per million tokens, as published by the provider; <code>cached</code>{' '}
        is the cache-<em>read</em> rate and <code>cache_write</code> the cache-<em>write</em> rate.
        A key matches model ids by prefix, so one entry covers a model and its dated variants. Leave{' '}
        <code>cached</code> blank and it is taken as a tenth of the input rate; leave{' '}
        <code>cache_write</code> blank and it is taken as 1.25x input. Both defaults are what
        current models charge.
      </Helper>

      {gaps.unpriced.length > 0 && (
        <Helper tight>
          These have recorded tokens but no rate, so their cost is left out of every total and they
          cannot trigger a budget.
        </Helper>
      )}
      {gaps.unpriced.map((row) => (
        <div key={row.model} className={styles.unpricedRow}>
          <div className={styles.unpricedHead}>
            <code className={styles.unpricedModel}>{row.model}</code>
            <span className={styles.unpricedMeta}>
              {row.sessions} session{row.sessions === 1 ? '' : 's'} ·{' '}
              {formatTokens(row.total_tokens)} tokens
            </span>
            {editing !== row.model && (
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => beginEdit(row.model, null)}
              >
                Set a price
              </button>
            )}
          </div>
          {editing === row.model && fields(row.model)}
        </div>
      ))}

      {gaps.stale.length > 0 && (
        <Helper tight>
          These have recorded usage but resolve to a price row older than the model id names, so
          their cost is estimated at an older generation&apos;s rate. Set a rate to correct it.
        </Helper>
      )}
      {gaps.stale.map((row) => (
        <div key={row.model} className={styles.unpricedRow}>
          <div className={styles.unpricedHead}>
            <code className={styles.unpricedModel}>{row.model}</code>
            <span className={styles.unpricedMeta}>
              {row.sessions} session{row.sessions === 1 ? '' : 's'} ·{' '}
              {formatTokens(row.total_tokens)} tokens
            </span>
            {editing !== row.model && (
              <button
                type="button"
                className={styles.compactButton}
                onClick={() => beginEdit(row.model, null)}
              >
                Set a price
              </button>
            )}
          </div>
          {editing === row.model && fields(row.model)}
        </div>
      ))}

      {gaps.overrides.length > 0 && (
        <>
          <Helper tight>Rates you have set. Removing one restores what this build ships.</Helper>
          {gaps.overrides.map((row) => (
            <div key={row.prefix} className={styles.unpricedRow}>
              <div className={styles.unpricedHead}>
                <code className={styles.unpricedModel}>{row.prefix}</code>
                <span className={styles.unpricedMeta}>
                  {row.price.input} in · {row.price.output} out · {row.price.cached} cached ·{' '}
                  {row.price.cache_write} cache write
                </span>
                {editing !== row.prefix && (
                  <>
                    <button
                      type="button"
                      className={styles.compactButton}
                      onClick={() => beginEdit(row.prefix, row.price)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={styles.compactButton}
                      onClick={() => void remove(row.prefix)}
                    >
                      Remove
                    </button>
                  </>
                )}
              </div>
              {editing === row.prefix && fields(row.prefix)}
            </div>
          ))}
        </>
      )}

      <div className={styles.unpricedRow}>
        <div className={styles.unpricedHead}>
          <span className={styles.unpricedMeta}>
            {check === null
              ? 'Compare these rates against the published rate card.'
              : `${check.compared} of ${check.published_rows} published models compared.`}
          </span>
          <button
            type="button"
            className={styles.compactButton}
            disabled={checking}
            onClick={() => void checkPublished()}
          >
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
        </div>
        {check !== null &&
          check.differences.length === 0 &&
          check.unpriced.length === 0 &&
          check.missing_tiers.length === 0 && (
            <span className={styles.unpricedMeta}>Every rate matches the published page.</span>
          )}
        {check?.differences.map((d) => (
          <span key={`${d.prefix}-${d.field}`} className={styles.unpricedMeta}>
            <code className={styles.unpricedModel}>{d.name}</code> {d.field}: ours {d.ours},
            published {d.theirs}
          </span>
        ))}
        {check !== null && check.unpriced.length > 0 && (
          <span className={styles.unpricedMeta}>
            Listed by the page, not priced here: {check.unpriced.join(', ')}
          </span>
        )}
        {check !== null && check.missing_tiers.length > 0 && (
          <span className={styles.unpricedMeta}>
            Prices a prompt-length tier this table has no multiplier for:{' '}
            {check.missing_tiers.join(', ')}
          </span>
        )}
      </div>

      {error && (
        <div className={styles.backupStatus} data-kind="err" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
