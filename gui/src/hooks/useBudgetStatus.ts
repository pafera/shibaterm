import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { logRejection } from '../lib/diagnosticLog';
import { useDomainStore } from '../stores/domain';
import type { BudgetStatus } from '../types';

/**
 * How often the meter re-reads spend. Slower than the monitor tick on
 * purpose — a budget figure doesn't move fast enough to justify frequent
 * queries, and a visibly-ticking number invites watching it.
 */
const REFRESH_MS = 60_000;

/**
 * Spend so far today and this month, against the configured ceilings.
 *
 * `null` until the first read lands, and `unconfigured` when no ceiling
 * exists: the caller renders nothing in both cases rather than a meter
 * against an invented limit.
 */
export function useBudgetStatus(): BudgetStatus | null {
  const [status, setStatus] = useState<BudgetStatus | null>(null);
  // Re-read immediately when ceilings change, not just on the interval.
  const budgets = useDomainStore((s) => s.budgets);

  const refresh = useCallback(() => {
    invoke<BudgetStatus>('get_budget_status')
      .then(setStatus)
      .catch(logRejection('get_budget_status'));
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh, budgets]);

  return status;
}
