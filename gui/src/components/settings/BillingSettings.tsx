import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { formatError } from '../../lib/errors';
import { onSubmitKey } from '../../lib/imeSubmit';
import { Helper, SectionHeader, Segmented, SettingRow } from './controls';
import type { BillingMode } from '../../types';
import styles from '../SettingsPanel.module.css';

const MODES: { value: BillingMode; label: string }[] = [
  { value: 'api', label: 'Per token' },
  { value: 'subscription', label: 'Flat fee' },
];

/**
 * Settings → Billing: how the user pays, which decides what dollar figures
 * mean. A flat-fee subscriber's marginal token cost is zero, so any dollar
 * budget crosses within hours and gets switched off, silently retiring the
 * runaway-session guard. See `config::budgets`.
 *
 * Fee is optional: mode alone stops the app calling an API valuation "spend";
 * the fee only drives the digest's effective-rate line, left unshown if blank.
 *
 * Writes through immediately, like Privacy: these settings change numbers read elsewhere in the app.
 */
export default function BillingSettings() {
  const { billing, setBilling } = useDomainStore(
    useShallow((s) => ({ billing: s.billing, setBilling: s.setBilling })),
  );
  const [error, setError] = useState<string | null>(null);
  // Held as text while typing: a number type saves "2" on the way to "200", and empty would become 0 via Number('').
  const [feeDraft, setFeeDraft] = useState<string | null>(null);

  const save = useCallback(
    async (mode: BillingMode, fee: number | undefined) => {
      const previous = billing;
      const next = { billing_mode: mode, ...(fee === undefined ? {} : { monthly_fee_usd: fee }) };
      setBilling(next);
      setError(null);
      try {
        await invoke('save_billing', { billingMode: mode, monthlyFeeUsd: fee ?? null });
      } catch (e) {
        setError(formatError(e));
        setBilling(previous);
      }
    },
    [billing, setBilling],
  );

  const changeMode = useCallback(
    (mode: BillingMode) => {
      // Drops the fee on switch back to per-token, or it reappears stale if the user switches again.
      void save(mode, mode === 'subscription' ? billing.monthly_fee_usd : undefined);
    },
    [billing.monthly_fee_usd, save],
  );

  const commitFee = useCallback(() => {
    if (feeDraft === null) return;
    const trimmed = feeDraft.trim();
    setFeeDraft(null);
    if (trimmed === '') {
      void save(billing.billing_mode, undefined);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError('A monthly fee must be a number of dollars greater than zero.');
      return;
    }
    void save(billing.billing_mode, parsed);
  }, [feeDraft, billing.billing_mode, save]);

  const feeValue = feeDraft ?? billing.monthly_fee_usd?.toString() ?? '';

  return (
    <>
      <SectionHeader title="BILLING" />
      <Helper tight>
        How you pay decides what the cost figures mean. On a flat-fee plan they are what your tokens{' '}
        <em>would have</em> cost at list price, not what you were billed — so the app labels them
        differently and recommends a token budget instead of a dollar one.
      </Helper>

      <SettingRow label="How you are billed">
        <Segmented
          options={MODES}
          value={billing.billing_mode}
          onChange={changeMode}
          groupLabel="Billing model"
        />
      </SettingRow>

      {billing.billing_mode === 'subscription' && (
        <>
          <SettingRow label="Monthly plan fee (USD)">
            <input
              className={styles.input}
              inputMode="decimal"
              placeholder="optional"
              aria-label="Monthly plan fee in US dollars"
              value={feeValue}
              onChange={(e) => setFeeDraft(e.target.value)}
              onBlur={commitFee}
              onKeyDown={(e) => onSubmitKey(e, commitFee)}
            />
          </SettingRow>
          <Helper tight>
            Optional. Naming it turns the digest total into an effective rate — what the flat fee
            bought at list prices. Leave it blank and the rest of this section still applies.
          </Helper>
        </>
      )}

      {error !== null && (
        <div className={styles.backupStatus} data-kind="err" role="alert">
          {error}
        </div>
      )}
    </>
  );
}
