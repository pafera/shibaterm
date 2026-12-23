import { describe, it, expect, beforeEach } from 'vitest';
import { useDomainStore } from './domain';
import type { Session } from '../types';

// A dense hydration payload — this is what a startup scan looks like, and the
// path where the immer-proxy diff cost the most.
const bigSession = (id: number): Session => ({
  id,
  project_id: 1 + (id % 20),
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: `/x/${id}`,
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status: 'active',
  external_id: null,
  title: `s${id}`,
  exit_code: null,
  tab_position: id,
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
});

describe('setSessions / reconcileSessions diff outside the immer producer', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [] });
  });

  it('setSessions on a 1,000-row hydration completes under 100 ms', () => {
    const rows = Array.from({ length: 1_000 }, (_, i) => bigSession(i));
    const start = performance.now();
    useDomainStore.getState().setSessions(rows);
    const elapsed = performance.now() - start;
    expect(useDomainStore.getState().sessions.length).toBe(1_000);
    expect(elapsed).toBeLessThan(100);
  });

  it('a no-op setSessions leaves the same array reference in place', () => {
    const rows = Array.from({ length: 200 }, (_, i) => bigSession(i));
    useDomainStore.getState().setSessions(rows);
    const first = useDomainStore.getState().sessions;
    // Same payload — no field changed — should be a no-op.
    useDomainStore.getState().setSessions(rows.map((r) => ({ ...r })));
    expect(useDomainStore.getState().sessions).toBe(first);
  });

  it('a no-op reconcileSessions leaves the same array reference in place', () => {
    const rows = Array.from({ length: 200 }, (_, i) => bigSession(i));
    useDomainStore.getState().setSessions(rows);
    const first = useDomainStore.getState().sessions;
    useDomainStore.getState().reconcileSessions(
      rows.map((r) => ({ ...r })),
      Date.now(),
    );
    expect(useDomainStore.getState().sessions).toBe(first);
  });

  it('a real change to one row updates that row', () => {
    const rows = Array.from({ length: 10 }, (_, i) => bigSession(i));
    useDomainStore.getState().setSessions(rows);
    const next = rows.map((r) => ({ ...r }));
    next[3] = { ...next[3], title: 'renamed' };
    useDomainStore.getState().setSessions(next);
    const after = useDomainStore.getState().sessions;
    expect(after[3].title).toBe('renamed');
    // Other rows keep identity — syncListInPlace only overwrites what differs.
    expect(after[0]).toBe(rows[0]);
    expect(after[9]).toBe(rows[9]);
  });
});
