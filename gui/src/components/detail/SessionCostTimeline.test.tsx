import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CostEstimate, PricedUsageBucket } from '../../types';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import SessionCostTimeline from './SessionCostTimeline';

const cost = (usd: number, unpriced_sessions = 0): CostEstimate => ({
  usd,
  unpriced_sessions,
  unmeasured_sessions: 0,
  long_context_sessions: 0,
});

const bucket = (
  bucketStart: number,
  usd: number,
  model: string | null = 'claude-opus-4-6',
  unpriced_sessions = 0,
): PricedUsageBucket => ({
  bucket_start: bucketStart,
  spend: {
    model,
    sessions: 1,
    usage: { input: 100, output: 0, cached: 0, cache_write: 0 },
    cost: cost(usd, unpriced_sessions),
    cache_hit_rate: null,
    cache_savings_usd: null,
  },
});

describe('SessionCostTimeline', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('renders a bar per bucket, never labelled as a turn', async () => {
    invokeMock.mockResolvedValue([bucket(1_770_000_000, 0.5), bucket(1_770_000_300, 1.5)]);
    render(<SessionCostTimeline sessionId={7} />);

    expect(await screen.findByRole('region', { name: /Spend over time/i })).toBeTruthy();
    expect(screen.getByRole('img')).toBeInTheDocument();
    expect(screen.getByText(/2 five-minute buckets/)).toBeInTheDocument();
    expect(screen.queryByText(/turn/i)).not.toBeInTheDocument();
  });

  it('sums two models sharing one bucket into a single bar', async () => {
    invokeMock.mockResolvedValue([
      bucket(1_770_000_000, 1, 'claude-opus-4-6'),
      bucket(1_770_000_000, 2, 'claude-haiku-4-5'),
    ]);
    render(<SessionCostTimeline sessionId={7} />);

    expect(await screen.findByText(/1 five-minute bucket\b/)).toBeInTheDocument();
    expect(screen.getByText(/\$3\.00/)).toBeInTheDocument();
  });

  it('flags a bucket that includes an unpriced model rather than hiding it', async () => {
    invokeMock.mockResolvedValue([bucket(1_770_000_000, 0, 'unpriced-model-xyz', 1)]);
    render(<SessionCostTimeline sessionId={7} />);

    expect(
      await screen.findByText(/some buckets include a model with no price set/),
    ).toBeInTheDocument();
  });

  it('says nothing was spent, rather than nothing happened', async () => {
    invokeMock.mockResolvedValue([]);
    render(<SessionCostTimeline sessionId={7} />);
    expect(await screen.findByText(/No spend recorded/)).toBeTruthy();
  });

  it('reports a failed lookup as no spend, not as a banner', async () => {
    invokeMock.mockRejectedValue(new Error('db gone'));
    render(<SessionCostTimeline sessionId={7} />);
    expect(await screen.findByText(/No spend recorded/)).toBeTruthy();
  });
});
