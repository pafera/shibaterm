import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { formatError } from '../../lib/errors';
import { onSubmitKey } from '../../lib/imeSubmit';
import { Helper, SectionHeader, SettingRow, Toggle } from './controls';
import type { BudgetsConfig } from '../../types';
import styles from '../SettingsPanel.module.css';

/** A ceiling the user can set, and everything that differs between the four. */
interface Ceiling {
  key: 'session_usd' | 'monthly_usd' | 'daily_usd' | 'session_tokens';
  label: string;
  unit: 'usd' | 'tokens';
  help: string;
}

const CEILINGS: Ceiling[] = [
  {
    key: 'session_tokens',
    label: 'Per session (tokens)',
    unit: 'tokens',
    help: 'The runaway-loop guard that works on any plan. Tokens are counted for every model, including ones the price table has never heard of — where a dollar ceiling cannot fire at all.',
  },
  {
    key: 'session_usd',
    label: 'Per session (USD)',
    unit: 'usd',
    help: 'Fires once per session. An agent stuck re-reading the same context bills steadily with nothing to show, and the session total is the number that grows.',
  },
  {
    key: 'daily_usd',
    label: 'Per day, all projects (USD)',
    unit: 'usd',
    help: 'The window the other two leave uncovered: a bad afternoon of ten individually-reasonable sessions crosses neither of them. Uses your local day.',
  },
  {
    key: 'monthly_usd',
    label: 'Per project, per month (USD)',
    unit: 'usd',
    help: 'Re-arms each calendar month, matching how the bills arrive. Per-project overrides are hand-edited in config.toml.',
  },
];

/**
 * Settings → Budgets: frontend for `config::budgets`'s four ceilings and rate
 * alert, previously only settable by hand-editing config.toml.
 *
 * Every ceiling is soft (notification only) since the cost figure is a floor
 * over priced models, and acting destructively on an admittedly-incomplete
 * number isn't defensible. Token ceiling listed first: the only one that fires
 * on an unpriced model or means anything on a flat-fee plan.
 *
 * Writes through immediately, like Billing: a ceiling shouldn't wait for panel close to arm.
 */
export default function BudgetSettings() {
  const { budgets, setBudgets, billingMode } = useDomainStore(
    useShallow((s) => ({
      budgets: s.budgets,
      setBudgets: s.setBudgets,
      billingMode: s.billing.billing_mode,
    })),
  );
  const [error, setError] = useState<string | null>(null);
  // Held as text while typing, like Billing's fee field: a number type would save "5" on the way to "500".
  const [drafts, setDrafts] = useState<Partial<Record<Ceiling['key'], string>>>({});

  const save = useCallback(
    async (next: BudgetsConfig) => {
      const previous = budgets;
      setBudgets(next);
      setError(null);
      try {
        await invoke('save_budgets', { budgets: next });
      } catch (e) {
        setError(formatError(e));
        setBudgets(previous);
      }
    },
    [budgets, setBudgets],
  );

  const commit = useCallback(
    (ceiling: Ceiling) => {
      const draft = drafts[ceiling.key];
      if (draft === undefined) return;
      const trimmed = draft.trim();
      setDrafts((d) => ({ ...d, [ceiling.key]: undefined }));

      // Blank clears the ceiling — the only UI way to turn one off; must not be conflated with zero.
      // `null`, not `delete`: the backend's Option<f64> round-trips as an
      // explicit null, never an absent key.
      if (trimmed === '') {
        void save({ ...budgets, [ceiling.key]: null });
        return;
      }

      const parsed = Number(trimmed);
      // Round before validating: a token budget of 0.4 passes a `> 0` check but
      // rounds to a ceiling of 0, which fires on the very first token — the
      // field's own error text promises a whole number greater than zero.
      const value = ceiling.unit === 'tokens' ? Math.round(parsed) : parsed;
      if (!Number.isFinite(value) || value <= 0) {
        setError(
          ceiling.unit === 'usd'
            ? 'A budget must be a number of dollars greater than zero. Clear the field to switch it off.'
            : 'A token budget must be a whole number greater than zero. Clear the field to switch it off.',
        );
        return;
      }
      void save({ ...budgets, [ceiling.key]: value });
    },
    [drafts, budgets, save],
  );

  // Mirrors `BudgetsConfig::warnings`'s flat-fee check: a dollar ceiling on a
  // subscription plan measures list-price cost, not what's billed, so it gets
  // crossed almost immediately and the runaway-session guard goes quiet.
  const hasUsdCeiling =
    budgets.session_usd !== null || budgets.monthly_usd !== null || budgets.daily_usd !== null;
  const dollarBudgetStale =
    hasUsdCeiling && billingMode === 'subscription' && budgets.session_tokens === null;

  return (
    <>
      <SectionHeader title="BUDGETS" />
      <Helper tight>
        Soft ceilings on estimated spend. Crossing one raises a notification and nothing else — no
        session is ever stopped or throttled, because the estimate only covers models the price
        table knows. Leave a field blank to switch that ceiling off.
      </Helper>

      {dollarBudgetStale && (
        <div className={styles.backupStatus} data-kind="err" role="alert">
          Billing is set to flat fee, so a dollar budget measures what tokens would have cost at
          list price, not what you're billed — it will cross and stay crossed. Set the per-session
          token budget instead to keep a runaway-session guard.
        </div>
      )}

      {CEILINGS.map((ceiling) => (
        <div key={ceiling.key}>
          <SettingRow label={ceiling.label}>
            <input
              className={styles.input}
              inputMode={ceiling.unit === 'usd' ? 'decimal' : 'numeric'}
              placeholder="off"
              aria-label={ceiling.label}
              value={drafts[ceiling.key] ?? budgets[ceiling.key]?.toString() ?? ''}
              onChange={(e) => setDrafts((d) => ({ ...d, [ceiling.key]: e.target.value }))}
              onBlur={() => commit(ceiling)}
              onKeyDown={(e) => onSubmitKey(e, () => commit(ceiling))}
            />
          </SettingRow>
          <Helper tight>{ceiling.help}</Helper>
        </div>
      ))}

      <SettingRow label="Warn on a spending spike">
        <Toggle
          label="Warn on a spending spike"
          on={budgets.rate_alerts}
          onToggle={() => void save({ ...budgets, rate_alerts: !budgets.rate_alerts })}
        />
      </SettingRow>
      <Helper tight>
        Compares a session against its own baseline rather than against a number you set, so it
        needs no configuration and notices a runaway loop while it is still cheap — before any
        cumulative ceiling could have been crossed.
      </Helper>

      {error !== null && (
        <div className={styles.backupStatus} data-kind="err" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
