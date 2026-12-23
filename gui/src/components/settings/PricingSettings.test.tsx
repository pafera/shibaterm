import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

const fetchPricingMock = vi.fn();
vi.mock('../../lib/pricingCheck', () => ({
  fetchPublishedPricing: (...args: unknown[]) => fetchPricingMock(...args),
}));

import PricingSettings from './PricingSettings';

const EMPTY = { unpriced: [], stale: [], overrides: [] };
const ONE_UNPRICED = {
  unpriced: [{ model: 'claude-opus-9', sessions: 3, total_tokens: 1_200_000 }],
  stale: [],
  overrides: [],
};
const ONE_STALE = {
  unpriced: [],
  stale: [{ model: 'claude-opus-4-5-20251101', sessions: 2, total_tokens: 800_000 }],
  overrides: [],
};

function mockGaps(answer: unknown) {
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'get_pricing_gaps') {
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    }
    return Promise.resolve(undefined);
  });
}

const rate = (name: string) => screen.getByRole('textbox', { name });
const setCalls = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'set_model_price');

describe('PricingSettings', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    fetchPricingMock.mockReset();
  });

  it('offers the published-rate check when every model in use is priced', async () => {
    mockGaps(EMPTY);
    render(<PricingSettings />);
    // The normal state: no gap to fix, so no rate fields — but the check stays,
    // because a *stale rate* is exactly what no gap list can show.
    expect(await screen.findByRole('button', { name: 'Check for updates' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Set a price' })).not.toBeInTheDocument();
  });

  it('reports a published rate the table disagrees with', async () => {
    fetchPricingMock.mockResolvedValue('# Pricing');
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === 'get_pricing_gaps') return Promise.resolve(EMPTY);
      if (cmd === 'check_pricing_against_published') {
        return Promise.resolve({
          published_rows: 2,
          compared: 2,
          differences: [
            {
              name: 'Claude Fable 5.1',
              prefix: 'claude-fable-5-1',
              field: 'output',
              ours: 40,
              theirs: 50,
            },
          ],
          unpriced: [],
          missing_tiers: [],
        });
      }
      return Promise.resolve(undefined);
    });

    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Check for updates' }));

    // The panel never compares rates itself.
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('check_pricing_against_published', {
        markdown: '# Pricing',
      }),
    );
    expect(await screen.findByText(/published 50/)).toBeInTheDocument();
    expect(screen.getByText(/2 of 2 published models compared/)).toBeInTheDocument();
  });

  it('lists an unpriced model verbatim, with what it has spent', async () => {
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    // Verbatim, because this is what a `[pricing.models]` key must prefix-match.
    expect(await screen.findByText('claude-opus-9')).toBeInTheDocument();
    expect(screen.getByText(/3 sessions/)).toBeInTheDocument();
  });

  it('writes the rates it was given and re-reads the gaps', async () => {
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }));

    fireEvent.change(rate('input'), { target: { value: '5' } });
    fireEvent.change(rate('output'), { target: { value: '25' } });
    fireEvent.change(rate('cached'), { target: { value: '0.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(setCalls()).toHaveLength(1));
    expect(setCalls()[0][1]).toEqual({
      prefix: 'claude-opus-9',
      price: { input: 5, output: 25, cached: 0.5 },
    });
  });

  it('refuses a blank required rate rather than saving it as free', async () => {
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }));
    fireEvent.change(rate('input'), { target: { value: '5' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    // `Number('')` is 0, which the backend would accept — "not filled in" must
    // not silently become "this model is free". `output` is still blank here.
    expect(await screen.findByText(/Fill in the input and output rates/)).toBeInTheDocument();
    expect(setCalls()).toHaveLength(0);
  });

  // The cache-read rate is the one field where blank is an answer rather than
  // an omission: every current model charges a tenth of input, so the backend
  // derives it. Sending `0` instead would price every cache read at nothing —
  // and cache reads are the largest token bucket in agentic use, so that is the
  // single most expensive way this form could be wrong.
  it('omits a blank cache-read rate so the backend derives it', async () => {
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }));
    fireEvent.change(rate('input'), { target: { value: '5' } });
    fireEvent.change(rate('output'), { target: { value: '25' } });

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(setCalls()).toHaveLength(1));
    const sent = setCalls()[0][1] as { price: Record<string, unknown> };
    expect(sent.price).toEqual({ input: 5, output: 25 });
    expect('cached' in sent.price).toBe(false);
  });

  it('refuses a negative rate', async () => {
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }));
    for (const f of ['input', 'output', 'cached']) {
      fireEvent.change(rate(f), { target: { value: '-1' } });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/zero or more/)).toBeInTheDocument();
    expect(setCalls()).toHaveLength(0);
  });

  it('starts a new rate blank rather than suggesting a number', async () => {
    // A suggestion accepted by pressing Save is exactly the wrong-but-confident
    // figure the unpriced state exists to avoid.
    mockGaps(ONE_UNPRICED);
    render(<PricingSettings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Set a price' }));
    expect(rate('input')).toHaveValue('');
  });

  it('lists a model resolving to an older row with the staleness reason', async () => {
    mockGaps(ONE_STALE);
    render(<PricingSettings />);
    expect(await screen.findByText('claude-opus-4-5-20251101')).toBeInTheDocument();
    expect(screen.getByText(/older than the model id names/)).toBeInTheDocument();
  });

  it('lets a rate the user set be edited and removed', async () => {
    mockGaps({
      unpriced: [],
      stale: [],
      overrides: [{ prefix: 'claude-opus-9', price: { input: 5, output: 25, cached: 0.5 } }],
    });
    render(<PricingSettings />);

    // Editing pre-fills from the stored rate — this is the repair path for a
    // typo, so starting blank would make the user retype what was right.
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(rate('output')).toHaveValue('25');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'clear_model_price')).toHaveLength(1),
    );
  });

  it('shows a backend refusal rather than swallowing it', async () => {
    mockGaps(new Error('config is read-only'));
    render(<PricingSettings />);
    expect(await screen.findByText(/read-only/)).toBeInTheDocument();
  });
});
