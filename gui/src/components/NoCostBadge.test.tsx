import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }));

import Digest from './Digest';
import Trends from './Trends';
import { SessionStats } from './SessionMetrics';
import NoCostBadge from './NoCostBadge';
import { useUiStore } from '../stores/ui';
import type { ActivityTrends, Digest as DigestData, Session } from '../types';

const NO_TOKENS = { input: 0, output: 0, cached: 0, cache_write: 0 };
const NO_COST = { usd: 0, unpriced_sessions: 0, unmeasured_sessions: 0, long_context_sessions: 0 };

const shibacodeDigest: DigestData = {
  since: '2026-06-15T00:00:00Z',
  until: '2026-06-21T00:00:00Z',
  sessions: 1,
  crashed: 0,
  total_duration_secs: 600,
  usage: NO_TOKENS,
  cost: NO_COST,
  billing_mode: 'api',
  projects: [
    {
      project_id: 1,
      name: 'alpha',
      path: '/code/alpha',
      sessions: 1,
      ended: 1,
      crashed: 0,
      live: 0,
      total_duration_secs: 600,
      tools: ['shibacode'],
      usage: NO_TOKENS,
      cost: NO_COST,
      by_model: [],
      is_repo: false,
      commits: [],
      commits_truncated: false,
      files: [],
      files_truncated: false,
    },
  ],
};

const shibaTrends: ActivityTrends = {
  since: shibacodeDigest.since,
  until: shibacodeDigest.until,
  by_day: [
    {
      day: '2026-06-15',
      sessions: 1,
      usage: NO_TOKENS,
      crashed: 0,
      cache_hit_rate: null,
      cache_savings_usd: null,
    },
  ],
  by_project_week: [],
  by_model: [],
  by_branch: [],
  by_project_outcome: [],
  first_response: { samples: 0, median_secs: null, p90_secs: null, unmeasured_sessions: 0 },
  by_state: [],
  by_agent_tool: [],
  failures: {
    overall: { ok: 0, failed: 0, unmeasured: 0 },
    auto_accept: { ok: 0, failed: 0, unmeasured: 0 },
  },
  sessions: 1,
  usage: NO_TOKENS,
  cost: NO_COST,
};

const shibaSession: Session = {
  id: 1,
  project_id: 1,
  tool: 'shibacode',
  pane_id: null,
  pid: null,
  cwd: '/code/alpha',
  bg_color: null,
  started_at: '2026-06-15T10:00:00Z',
  ended_at: '2026-06-15T10:10:00Z',
  status: 'ended',
  external_id: null,
  title: null,
  exit_code: 0,
  tab_position: null,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
};

beforeEach(() => {
  useUiStore.getState().setDigestView('summary');
  invokeMock.mockReset();
  invokeMock.mockImplementation((cmd: string) => {
    if (cmd === 'get_session_digest') return Promise.resolve(shibacodeDigest);
    if (cmd === 'get_activity_trends') return Promise.resolve(shibaTrends);
    return Promise.resolve(null);
  });
});

describe('no-cost-data badge', () => {
  it('Digest renders it once a shibacode-only project is in scope', async () => {
    render(<Digest />);
    // Wait for the digest to arrive.
    await screen.findByText('alpha');
    // Totals row + project card row both show the badge.
    const badges = await screen.findAllByTestId('no-cost-data-badge');
    expect(badges.length).toBeGreaterThanOrEqual(2);
  });

  it('Trends renders it in the headline when hasShibaCode is true', () => {
    render(<Trends trends={shibaTrends} hasShibaCode />);
    expect(screen.getByTestId('no-cost-data-badge')).toBeInTheDocument();
  });

  it('Trends omits it when no shibacode sessions are in scope', () => {
    render(<Trends trends={shibaTrends} hasShibaCode={false} />);
    expect(screen.queryByTestId('no-cost-data-badge')).toBeNull();
  });

  it('DetailPanel session stats render it for a shibacode session', () => {
    render(<SessionStats session={shibaSession} />);
    expect(screen.getByTestId('no-cost-data-badge')).toBeInTheDocument();
  });

  it('DetailPanel session stats stay silent for non-shibacode zero-usage sessions', () => {
    // A brand-new claude-code session with zero usage yet — the block is
    // simply absent, no badge (claude-code IS priced, just not spent yet).
    render(<SessionStats session={{ ...shibaSession, tool: 'claude-code' }} />);
    expect(screen.queryByTestId('no-cost-data-badge')).toBeNull();
  });

  it('no longer singles shibacode out as a tool that never records usage', () => {
    // shibacode now has a state source that extracts real token usage, so
    // the badge's own message must describe this session, not indict the
    // tool across the board.
    render(<NoCostBadge tool="shibacode" />);
    const badge = screen.getByTestId('no-cost-data-badge');
    expect(badge.title).not.toMatch(/shibacode does not record/i);
    expect(badge.title.toLowerCase()).toContain('this session');
  });
});
