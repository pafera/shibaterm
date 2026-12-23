import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import Trends from './Trends';
import type { ActivityTrends, ProjectOutcome } from '../types';

beforeEach(() => {
  invokeMock.mockReset();
  // Default: no priced models to offer, so the "what if?" control renders
  // nothing and every pre-existing test is unaffected.
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'list_priced_models') return Promise.resolve([]);
    return Promise.resolve(null);
  });
});

const NO_TOKENS = { input: 0, output: 0, cached: 0, cache_write: 0 };
const NO_COST = { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 };

const trends = (overrides: Partial<ActivityTrends> = {}): ActivityTrends => ({
  since: '2026-06-15T00:00:00Z',
  until: '2026-06-21T00:00:00Z',
  by_day: [
    {
      day: '2026-06-15',
      sessions: 3,
      usage: NO_TOKENS,
      crashed: 0,
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
    {
      day: '2026-06-16',
      sessions: 0,
      usage: NO_TOKENS,
      crashed: 0,
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
    {
      day: '2026-06-17',
      sessions: 1,
      usage: NO_TOKENS,
      crashed: 0,
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
  ],
  by_project_week: [
    {
      project_id: 1,
      name: 'alpha',
      week_start: '2026-06-15',
      sessions: 3,
      usage: { input: 1000, output: 200, cached: 0, cache_write: 0 },
      cost: { usd: 4, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
    },
    {
      project_id: 2,
      name: 'beta',
      week_start: '2026-06-15',
      sessions: 1,
      usage: NO_TOKENS,
      cost: NO_COST,
    },
  ],
  by_model: [
    {
      model: 'claude-opus-4-6',
      sessions: 3,
      usage: { input: 1000, output: 200, cached: 0, cache_write: 0 },
      cost: { usd: 4, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
  ],
  by_branch: [
    {
      branch: 'feature-x',
      sessions: 2,
      usage: { input: 800, output: 100, cached: 0, cache_write: 0 },
      cost: { usd: 3, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
    },
  ],
  by_project_outcome: [],
  first_response: { samples: 3, median_secs: 120, p90_secs: 600, unmeasured_sessions: 0 },
  by_state: [],
  by_agent_tool: [],
  failures: {
    overall: { ok: 0, failed: 0, unmeasured: 0 },
    auto_accept: { ok: 0, failed: 0, unmeasured: 0 },
  },
  sessions: 4,
  usage: { input: 1000, output: 200, cached: 0, cache_write: 0 },
  cost: { usd: 4, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 },
  ...overrides,
});

describe('Trends', () => {
  it('renders one bar per day, quiet days included', () => {
    render(<Trends trends={trends()} />);
    const chart = screen.getByRole('img', { name: /Jun 15: 3/ });
    // The empty day is a bar with a marker, not a missing element — a series
    // that skipped its gaps would render a fortnight off as a streak.
    expect(chart.children).toHaveLength(3);
    expect(chart.children[1].getAttribute('data-empty')).toBe('true');
    expect(chart.getAttribute('aria-label')).toContain('Jun 16: 0');
  });

  it('names the busiest day so the unlabelled y-axis has a scale', () => {
    render(<Trends trends={trends()} />);
    expect(screen.getByLabelText('Sessions per day')).toHaveTextContent('busiest day: 3');
  });

  it('draws one small-multiple row per project, spend first', () => {
    render(<Trends trends={trends()} />);
    const section = screen.getByLabelText('Weekly spend by project');
    expect(within(section).getByText('alpha')).toBeTruthy();
    expect(within(section).getByText('beta')).toBeTruthy();
  });

  it('falls back to sessions and says so when nothing in the window was priced', () => {
    // A flat row of zeros because every model was unpriced reads as "these
    // projects cost nothing", which is a different claim entirely.
    render(
      <Trends
        trends={trends({
          cost: { usd: 0, unpriced_sessions: 4, unmeasured_sessions: 0, long_context_sessions: 0 },
          by_project_week: [
            {
              project_id: 1,
              name: 'alpha',
              week_start: '2026-06-15',
              sessions: 3,
              usage: NO_TOKENS,
              cost: {
                usd: 0,
                unpriced_sessions: 3,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Weekly sessions by project');
    expect(section).toHaveTextContent('no session in this window had a priced model');
    expect(within(section).getByText('3 sessions')).toBeTruthy();
  });

  it('states how many projects it did not draw', () => {
    render(
      <Trends
        trends={trends({
          by_project_week: Array.from({ length: 9 }, (_, i) => ({
            project_id: i,
            name: `p${i}`,
            week_start: '2026-06-15',
            sessions: 9 - i,
            usage: NO_TOKENS,
            cost: {
              usd: 9 - i,
              unpriced_sessions: 0,
              unmeasured_sessions: 0,
              long_context_sessions: 0,
            },
          })),
        })}
      />,
    );
    expect(screen.getByText(/3 more projects not shown/)).toBeTruthy();
  });

  it('draws one row per branch, labelled avg $/session, never per commit', () => {
    render(<Trends trends={trends()} />);
    const section = screen.getByLabelText('Spend per branch');
    expect(within(section).getByText('feature-x')).toBeTruthy();
    expect(within(section).getByText(/avg \$1\.50\/session/)).toBeTruthy();
    expect(section.textContent).not.toContain('per commit');
  });

  it('falls back to session counts per branch when nothing was priced', () => {
    render(
      <Trends
        trends={trends({
          cost: { usd: 0, unpriced_sessions: 2, unmeasured_sessions: 0, long_context_sessions: 0 },
          by_branch: [
            {
              branch: 'feature-x',
              sessions: 2,
              usage: NO_TOKENS,
              cost: {
                usd: 0,
                unpriced_sessions: 2,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Spend per branch');
    expect(section).toHaveTextContent('no session in this window had a priced model');
    expect(within(section).getByText('2 sessions')).toBeTruthy();
  });

  it('states how many branches it did not draw', () => {
    render(
      <Trends
        trends={trends({
          by_branch: Array.from({ length: 8 }, (_, i) => ({
            branch: `b${i}`,
            sessions: 8 - i,
            usage: NO_TOKENS,
            cost: {
              usd: 8 - i,
              unpriced_sessions: 0,
              unmeasured_sessions: 0,
              long_context_sessions: 0,
            },
          })),
        })}
      />,
    );
    expect(screen.getByText(/2 more branches not shown/)).toBeTruthy();
  });

  it('renders nothing when no session recorded a git branch', () => {
    render(<Trends trends={trends({ by_branch: [] })} />);
    expect(screen.queryByLabelText('Spend per branch')).toBeNull();
  });

  it('shows a model with no price as an em dash rather than $0.00', () => {
    render(
      <Trends
        trends={trends({
          by_model: [
            {
              model: 'something-unpriced',
              sessions: 2,
              usage: { input: 500, output: 500, cached: 0, cache_write: 0 },
              cost: {
                usd: 0,
                unpriced_sessions: 2,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
              cache_hit_rate: null,
              cache_savings_usd: null,
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Tokens by model');
    expect(within(section).getByText('something-unpriced')).toBeTruthy();
    expect(within(section).getByText('1.0k')).toBeTruthy();
    // `describeCost`'s "no priced sessions" phrasing is written for a totals
    // line; repeated down a narrow column it reads as an error rather than as
    // an absent price, so the cell is a dash and the sentence is its tooltip.
    expect(within(section).getByText('—')).toBeTruthy();
    expect(within(section).getByTitle(/no price set/)).toBeTruthy();
  });

  it('shows the cache hit rate and net dollars saved next to a model bar', () => {
    render(
      <Trends
        trends={trends({
          by_model: [
            {
              model: 'claude-opus-4-5',
              sessions: 3,
              usage: { input: 100_000, output: 1_000, cached: 900_000, cache_write: 0 },
              cost: {
                usd: 5,
                unpriced_sessions: 0,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
              cache_hit_rate: 0.9,
              cache_savings_usd: 3.25,
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Tokens by model');
    expect(within(section).getByText(/90% cache hit rate/)).toBeTruthy();
    expect(within(section).getByText(/\$3\.25 saved/)).toBeTruthy();
  });

  it('names a net cost, not a negative saving, when cache writes outweigh the reads', () => {
    render(
      <Trends
        trends={trends({
          by_model: [
            {
              model: 'claude-opus-4-5',
              sessions: 1,
              usage: { input: 0, output: 0, cached: 0, cache_write: 1_000_000 },
              cost: {
                usd: 6.25,
                unpriced_sessions: 0,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
              cache_hit_rate: 0,
              cache_savings_usd: -1.25,
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Tokens by model');
    expect(within(section).getByText(/net cost \$1\.25/)).toBeTruthy();
  });

  it('shows the hit rate alone, flagged unpriced, when the model has no price row', () => {
    render(
      <Trends
        trends={trends({
          by_model: [
            {
              model: 'something-unpriced',
              sessions: 1,
              usage: { input: 100, output: 0, cached: 900, cache_write: 0 },
              cost: {
                usd: 0,
                unpriced_sessions: 1,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              },
              cache_hit_rate: 0.9,
              cache_savings_usd: null,
            },
          ],
        })}
      />,
    );
    const section = screen.getByLabelText('Tokens by model');
    expect(within(section).getByText(/90% cache hit rate/)).toBeTruthy();
    expect(within(section).getByText(/\$ unavailable \(model unpriced\)/)).toBeTruthy();
  });

  it('names the bucket a session with no reported model lands in', () => {
    render(
      <Trends
        trends={trends({
          by_model: [
            {
              model: null,
              sessions: 1,
              usage: { input: 10, output: 5, cached: 0, cache_write: 0 },
              cost: NO_COST,
              cache_hit_rate: null,
              cache_savings_usd: null,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('model not reported')).toBeTruthy();
  });

  it('carries the first-response caveat where the number is read', () => {
    render(
      <Trends
        trends={trends({
          first_response: {
            samples: 3,
            median_secs: 125,
            p90_secs: 600,
            unmeasured_sessions: 37,
          },
        })}
      />,
    );
    expect(screen.getByText(/median of 3; 37 sessions recorded no turn boundary/)).toBeTruthy();
  });

  it('says how many sessions reported no usage at all', () => {
    // Distinct from "no price": those tokens were never counted, so they are in
    // the session total and in none of the token figures.
    render(
      <Trends
        trends={trends({
          cost: { usd: 4, unpriced_sessions: 0, unmeasured_sessions: 5, long_context_sessions: 0 },
        })}
      />,
    );
    expect(screen.getByText(/5 sessions ran on a tool that reports no usage/)).toBeTruthy();
  });

  it('uses the singular when exactly one session reported no usage', () => {
    render(
      <Trends
        trends={trends({
          cost: { usd: 4, unpriced_sessions: 0, unmeasured_sessions: 1, long_context_sessions: 0 },
        })}
      />,
    );
    expect(screen.getByText(/1 session ran on a tool that reports no usage/)).toBeTruthy();
  });

  it('states how many models it did not draw, past the top 8', () => {
    const models = Array.from({ length: 10 }, (_, i) => ({
      model: `model-${i}`,
      sessions: 1,
      usage: { input: 100 * (10 - i), output: 0, cached: 0, cache_write: 0 },
      cost: NO_COST,
      cache_hit_rate: null,
      cache_savings_usd: null,
    }));
    render(<Trends trends={trends({ by_model: models })} />);
    expect(screen.getByText(/2 more models not shown/)).toBeTruthy();
  });

  it('omits a chart it has no rows for rather than drawing an empty frame', () => {
    render(<Trends trends={trends({ by_project_week: [], by_model: [] })} />);
    expect(screen.queryByLabelText(/by project/)).toBeNull();
    expect(screen.queryByLabelText('Tokens by model')).toBeNull();
    expect(screen.getByLabelText('Sessions per day')).toBeTruthy();
  });
});

describe('the three series that were missing', () => {
  /// A crash count is only readable against the session count beside it —
  /// three out of four is a bad day and three out of two hundred is noise, and
  /// two charts on two scales present those identically.
  it('shows the cache hit rate per day rather than only a window total', () => {
    render(
      <Trends
        trends={trends({
          by_day: [
            {
              day: '2026-06-15',
              sessions: 1,
              usage: NO_TOKENS,
              crashed: 0,
              cache_hit_rate: 0.5,
              cache_savings_usd: 1.25,
            },
            {
              day: '2026-06-16',
              sessions: 1,
              usage: NO_TOKENS,
              crashed: 0,
              cache_hit_rate: null,
              cache_savings_usd: null,
            },
          ],
        })}
      />,
    );
    // The average is over the days that measured one — the unmeasured day must
    // not drag it to 25%, and its bar must not read as "0% cached".
    expect(screen.getByText(/50% of input from cache/)).toBeInTheDocument();
    expect(screen.getByText(/\$1\.25 saved/)).toBeInTheDocument();
  });

  it('tints the day a crash happened on rather than charting crashes apart', () => {
    const { container } = render(
      <Trends
        trends={trends({
          by_day: [
            {
              day: '2026-06-15',
              sessions: 4,
              usage: NO_TOKENS,
              crashed: 3,
              cache_hit_rate: null,
              cache_savings_usd: null,
            },
            {
              day: '2026-06-16',
              sessions: 4,
              usage: NO_TOKENS,
              crashed: 0,
              cache_hit_rate: null,
              cache_savings_usd: null,
            },
          ],
        })}
      />,
    );
    expect(container.querySelectorAll('[data-crashed]')).toHaveLength(1);
    expect(screen.getByText(/3 crashed in this window/)).toBeTruthy();
  });

  /// An agent waiting for you is an agent that has stopped, and the ratio is
  /// what says whether the unattended tooling here is earning its keep.
  it('shows waiting against working as one composition', () => {
    render(
      <Trends
        trends={trends({
          by_state: [
            { state: 'active', seconds: 3600 },
            { state: 'waiting', seconds: 1200 },
          ],
        })}
      />,
    );
    expect(screen.getByText('Where the time went')).toBeTruthy();
    expect(screen.getByText(/active 75%/)).toBeTruthy();
    expect(screen.getByText(/waiting 25%/)).toBeTruthy();
  });

  /// `ended` is a transition to nowhere. Including it would make a window full
  /// of short sessions read as time spent doing nothing.
  it('leaves terminal states out of the composition', () => {
    render(
      <Trends
        trends={trends({
          by_state: [
            { state: 'active', seconds: 100 },
            { state: 'ended', seconds: 900 },
          ],
        })}
      />,
    );
    expect(screen.getByText(/active 100%/)).toBeTruthy();
    expect(screen.queryByText(/ended/)).toBeNull();
  });

  it('draws no time chart at all when nothing was timed', () => {
    render(<Trends trends={trends({ by_state: [] })} />);
    expect(screen.queryByText('Where the time went')).toBeNull();
  });

  /// An MCP tool call leaves no trace in the terminal beyond whatever the tool
  /// chose to print, so the conversation index is the only record of this.
  it('charts what the agents reached for', () => {
    render(
      <Trends
        trends={trends({
          by_agent_tool: [
            { name: 'Edit', calls: 40 },
            { name: 'Bash', calls: 10 },
          ],
        })}
      />,
    );
    expect(screen.getByText('Tools called')).toBeTruthy();
    expect(screen.getByText(/50 calls in this window/)).toBeTruthy();
    expect(screen.getByText('Edit')).toBeTruthy();
  });

  /// The index is built in the background, so "nothing to show yet" and "no
  /// tools were called" are different facts and neither is a row of zeros.
  it('draws no tool chart when the index has nothing to say', () => {
    render(<Trends trends={trends({ by_agent_tool: [] })} />);
    expect(screen.queryByText('Tools called')).toBeNull();
  });

  it('shows the failure rate and auto-accept outcome counts', () => {
    render(
      <Trends
        trends={trends({
          failures: {
            overall: { ok: 3, failed: 1, unmeasured: 0 },
            auto_accept: { ok: 2, failed: 1, unmeasured: 0 },
          },
        })}
      />,
    );
    expect(screen.getByText('Failure rate')).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByText('Auto-accept sessions')).toBeTruthy();
    expect(screen.getByText('2 ok / 1 failed')).toBeTruthy();
  });

  it('omits the failure rate when nothing in the window has a known outcome', () => {
    render(
      <Trends
        trends={trends({
          failures: {
            overall: { ok: 0, failed: 0, unmeasured: 0 },
            auto_accept: { ok: 0, failed: 0, unmeasured: 0 },
          },
        })}
      />,
    );
    expect(screen.queryByText('Failure rate')).toBeNull();
    expect(screen.queryByText('Auto-accept sessions')).toBeNull();
  });
});

describe('the model-mix what-if control', () => {
  it('renders nothing when the price table has nothing to offer', async () => {
    render(<Trends trends={trends()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_priced_models'));
    expect(screen.queryByLabelText(/What if this window ran on/)).toBeNull();
  });

  it("reprices the window's own by_model data at the chosen target, no extra fetch of usage", async () => {
    invokeMock.mockImplementation((cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'list_priced_models') return Promise.resolve(['claude-haiku-4-6']);
      if (cmd === 'reprice_window') {
        expect(args?.byModel).toEqual(
          trends().by_model.map((m) => ({ model: m.model, sessions: m.sessions, usage: m.usage })),
        );
        expect(args?.targetModel).toBe('claude-haiku-4-6');
        return Promise.resolve({ current_usd: 4, reprice_usd: 1, delta_usd: -3 });
      }
      return Promise.resolve(null);
    });
    render(<Trends trends={trends()} />);
    const select = await screen.findByLabelText(/What if this window ran on/);
    fireEvent.change(select, { target: { value: 'claude-haiku-4-6' } });
    expect(await screen.findByText('$4.00 → $1.00 at claude-haiku-4-6 (−$3.00)')).toBeTruthy();
  });
});

describe('cost per outcome', () => {
  const outcome = (over: Partial<ProjectOutcome>): ProjectOutcome => ({
    project_id: 1,
    name: 'alpha',
    sessions: 3,
    commits: 1,
    changed_lines: 40,
    files_truncated: false,
    usage: { input: 1000, output: 200, cached: 0, cache_write: 0 },
    cost: { ...NO_COST, usd: 4 },
    usd_per_commit: null,
    tokens_per_changed_line: null,
    ...over,
  });

  it('shows the counts and refuses a ratio built on one commit', () => {
    render(<Trends trends={trends({ by_project_outcome: [outcome({})] })} />);
    expect(screen.getByText('Cost per outcome')).toBeTruthy();
    expect(screen.getByText(/1 commit — too few to average/)).toBeTruthy();
  });

  it('reports $/commit and tokens/line once there is a basis', () => {
    render(
      <Trends
        trends={trends({
          by_project_outcome: [
            outcome({ commits: 4, usd_per_commit: 1, tokens_per_changed_line: 30 }),
          ],
        })}
      />,
    );
    expect(screen.getByText(/\$1\.00\/commit/)).toBeTruthy();
    expect(screen.getByText(/30 tokens\/line/)).toBeTruthy();
  });

  it('renders nothing when no project had a worktree', () => {
    render(<Trends trends={trends({ by_project_outcome: [] })} />);
    expect(screen.queryByText('Cost per outcome')).toBeNull();
  });
});
