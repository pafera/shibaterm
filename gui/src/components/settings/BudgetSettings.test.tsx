import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import BudgetSettings from './BudgetSettings';
import { useDomainStore } from '../../stores/domain';
import { DEFAULT_BILLING, DEFAULT_BUDGETS } from '../../types';

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  useDomainStore.setState({ billing: DEFAULT_BILLING, budgets: DEFAULT_BUDGETS });
});

describe('BudgetSettings billing-mode warning', () => {
  it('stays quiet with no dollar ceiling set', () => {
    useDomainStore.setState({
      billing: { billing_mode: 'subscription' },
      budgets: { ...DEFAULT_BUDGETS },
    });
    render(<BudgetSettings />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays quiet on per-token billing even with a dollar ceiling set', () => {
    useDomainStore.setState({
      billing: DEFAULT_BILLING,
      budgets: { ...DEFAULT_BUDGETS, session_usd: 5 },
    });
    render(<BudgetSettings />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // A dollar ceiling on a flat-fee plan measures list-price cost, not what's
  // billed — it crosses almost immediately and the runaway-session guard
  // goes quiet with no signal until the next launch's toast.
  it('warns inline when a dollar ceiling is set on flat-fee billing', () => {
    useDomainStore.setState({
      billing: { billing_mode: 'subscription' },
      budgets: { ...DEFAULT_BUDGETS, session_usd: 5 },
    });
    render(<BudgetSettings />);
    expect(screen.getByRole('alert')).toHaveTextContent(/flat fee/i);
  });

  // The token ceiling still works on a flat-fee plan, so setting it retires the warning.
  it('stays quiet when a token ceiling covers a flat-fee plan', () => {
    useDomainStore.setState({
      billing: { billing_mode: 'subscription' },
      budgets: { ...DEFAULT_BUDGETS, session_usd: 5, session_tokens: 2_000_000 },
    });
    render(<BudgetSettings />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // The backend's Option<f64> round-trips as an explicit JSON `null`, never
  // an omitted key — an `undefined` check here would read every unset
  // ceiling as set and warn on every flat-fee config.
  it('treats an explicit null ceiling as unset, not as a dollar budget', () => {
    useDomainStore.setState({
      billing: { billing_mode: 'subscription' },
      budgets: {
        session_usd: null,
        monthly_usd: null,
        daily_usd: null,
        projects: {},
        session_tokens: null,
        rate_alerts: true,
      },
    });
    render(<BudgetSettings />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

// parsed <= 0 was checked before Math.round, so 0.4 passed and was saved as a
// ceiling of 0 — which fires on the first token, the opposite of the field's
// own "greater than zero" promise.
describe('BudgetSettings token ceiling', () => {
  it('rejects a sub-1 token budget instead of saving a ceiling of zero', async () => {
    render(<BudgetSettings />);
    const field = screen.getByLabelText('Per session (tokens)');
    fireEvent.change(field, { target: { value: '0.4' } });
    fireEvent.blur(field);

    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(/whole number greater than zero/i),
    );
    expect(invoke.mock.calls.filter((c) => c[0] === 'save_budgets')).toHaveLength(0);
  });

  it('rounds a fractional token budget to a whole ceiling', async () => {
    render(<BudgetSettings />);
    const field = screen.getByLabelText('Per session (tokens)');
    fireEvent.change(field, { target: { value: '1.6' } });
    fireEvent.blur(field);

    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('save_budgets', {
        budgets: { ...DEFAULT_BUDGETS, session_tokens: 2 },
      }),
    );
  });
});
