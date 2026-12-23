import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import BillingSettings from './BillingSettings';
import { useDomainStore } from '../../stores/domain';
import { DEFAULT_BILLING } from '../../types';

const fee = () => screen.getByLabelText('Monthly plan fee in US dollars') as HTMLInputElement;
const saves = () => invoke.mock.calls.filter((c) => c[0] === 'save_billing');

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  useDomainStore.setState({ billing: DEFAULT_BILLING });
});

describe('BillingSettings', () => {
  it('starts on per-token billing and hides the fee field', () => {
    render(<BillingSettings />);
    expect(screen.getByRole('button', { name: 'Per token' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.queryByLabelText('Monthly plan fee in US dollars')).not.toBeInTheDocument();
  });

  it('switching to a flat fee saves the mode and reveals the fee field', async () => {
    render(<BillingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Flat fee' }));

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0][1]).toEqual({ billingMode: 'subscription', monthlyFeeUsd: null });
    expect(fee()).toBeInTheDocument();
  });

  it('commits a typed fee on blur', async () => {
    useDomainStore.setState({ billing: { billing_mode: 'subscription' } });
    render(<BillingSettings />);
    fireEvent.change(fee(), { target: { value: '200' } });
    fireEvent.blur(fee());

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0][1]).toEqual({ billingMode: 'subscription', monthlyFeeUsd: 200 });
  });

  // A fee reaches a division in the effective-rate line, so zero and negative
  // have to be refused rather than clamped — a "0x" leverage figure would be a
  // confidently-formatted nonsense number, which is the failure the whole cost
  // subsystem is built to avoid.
  it('refuses a fee that cannot produce an effective rate', async () => {
    useDomainStore.setState({ billing: { billing_mode: 'subscription' } });
    render(<BillingSettings />);
    for (const bad of ['0', '-5', 'abc']) {
      fireEvent.change(fee(), { target: { value: bad } });
      fireEvent.blur(fee());
      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(saves()).toHaveLength(0);
    }
  });

  // Blank is a valid answer meaning "I have a plan but do not want the
  // effective-rate line", which is different from an invalid one.
  it('accepts a blank fee as an omission rather than an error', async () => {
    useDomainStore.setState({ billing: { billing_mode: 'subscription', monthly_fee_usd: 200 } });
    render(<BillingSettings />);
    fireEvent.change(fee(), { target: { value: '' } });
    fireEvent.blur(fee());

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0][1]).toEqual({ billingMode: 'subscription', monthlyFeeUsd: null });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Switching back to per-token billing must not leave a fee behind: nothing
  // reads it, and it would reappear stale if the user ever switched again.
  it('drops the fee when returning to per-token billing', async () => {
    useDomainStore.setState({ billing: { billing_mode: 'subscription', monthly_fee_usd: 200 } });
    render(<BillingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Per token' }));

    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0][1]).toEqual({ billingMode: 'api', monthlyFeeUsd: null });
  });

  // The optimistic write has to be undone, or the panel keeps showing a setting
  // the backend rejected — which is the state a user would then act on.
  it('rolls the store back when the save fails', async () => {
    invoke.mockRejectedValue(new Error('disk full'));
    render(<BillingSettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Flat fee' }));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(useDomainStore.getState().billing.billing_mode).toBe('api'));
  });
});
