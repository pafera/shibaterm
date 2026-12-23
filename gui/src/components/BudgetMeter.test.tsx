import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import BudgetMeter from './BudgetMeter';
import type { BudgetForecast } from '../types';

const meter = (
  spent: number,
  limit: number,
  unpriced = 0,
  forecast: BudgetForecast = { kind: 'NoBudget' },
) => ({
  spent_usd: spent,
  limit_usd: limit,
  unpriced_sessions: unpriced,
  forecast,
});

const bar = (container: HTMLElement) =>
  container.querySelector('[data-state]') as HTMLElement | null;

describe('BudgetMeter', () => {
  it('reads the spend, the ceiling and the fraction in one accessible string', () => {
    render(<BudgetMeter meter={meter(3, 10)} window="daily" />);
    // Three separate stops — "Today", "30", "%" — is worse than one sentence,
    // and the bar itself is decorative.
    expect(screen.getByLabelText(/Today budget: \$3\.00 of \$10\.00, 30%/)).toBeTruthy();
  });

  it('warns before the ceiling rather than only at it', () => {
    const { container } = render(<BudgetMeter meter={meter(8.5, 10)} window="daily" />);
    expect(bar(container)?.dataset.state).toBe('warn');
  });

  it('marks the ceiling as crossed', () => {
    const { container } = render(<BudgetMeter meter={meter(12, 10)} window="daily" />);
    expect(bar(container)?.dataset.state).toBe('over');
  });

  /// "How far over am I" is the question at that point, and a pinned bar
  /// answers it with nothing — so the bar caps and the figure does not.
  it('keeps counting past the ceiling even though the bar caps', () => {
    const { container } = render(<BudgetMeter meter={meter(25, 10)} window="daily" />);
    expect(screen.getByLabelText(/250%/)).toBeTruthy();
    const fill = container.querySelector('span > span > span') as HTMLElement;
    expect(fill.style.width).toBe('100%');
  });

  /// The caveat travels with the number, as everywhere else that prints a
  /// dollar figure here: silently omitting unpriced sessions reads as "you are
  /// at 40%" when the true figure is unknown.
  it('says when the figure is an undercount', () => {
    render(<BudgetMeter meter={meter(4, 10, 2)} window="daily" />);
    expect(
      screen.getByText(/2 sessions in this window used a model with no published rate/),
    ).toBeTruthy();
  });

  it('drops the caveat in the status-bar form, which has one line', () => {
    render(<BudgetMeter meter={meter(4, 10, 2)} window="daily" compact />);
    expect(screen.queryByText(/no published rate/)).toBeNull();
  });

  it('does not divide by a zero ceiling', () => {
    const { container } = render(<BudgetMeter meter={meter(4, 0)} window="daily" />);
    expect(bar(container)?.dataset.state).toBe('ok');
    expect(screen.getByLabelText(/0%/)).toBeTruthy();
  });

  it('shows the forecast line under the meter, worded for its window', () => {
    render(
      <BudgetMeter
        meter={meter(4, 10, 0, { kind: 'WillCross', days_from_now: 5 })}
        window="monthly"
      />,
    );
    expect(screen.getByText(/On track to cross the monthly budget in 5 days/)).toBeTruthy();
  });

  it('names a daily ceiling as daily, never as monthly', () => {
    render(
      <BudgetMeter
        meter={meter(4, 10, 0, { kind: 'WillCross', days_from_now: 2 })}
        window="daily"
      />,
    );
    expect(screen.getByText(/On track to cross the daily budget in 2 days/)).toBeTruthy();
  });

  it('carries a terse forecast on the status-bar form', () => {
    render(
      <BudgetMeter
        meter={meter(4, 10, 0, { kind: 'WillCross', days_from_now: 5 })}
        window="monthly"
        compact
      />,
    );
    expect(screen.getByText(/at this rate, monthly cap on/)).toBeTruthy();
    expect(screen.queryByText(/On track to cross/)).toBeNull();
  });

  it('shows no forecast marker on the status bar when nothing is projected', () => {
    render(<BudgetMeter meter={meter(4, 10, 0, { kind: 'NoBurn' })} window="daily" compact />);
    expect(screen.queryByText(/at this rate/)).toBeNull();
  });
});
