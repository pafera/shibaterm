import { describe, it, expect } from 'vitest';
import { produce } from 'immer';
import { indexById } from './byId';
import { useDomainStore } from '../stores/domain';
import { Session } from '../types';

const makeSession = (id: number, status: Session['status'] = 'active'): Session => ({
  id,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
  external_id: null,
  title: null,
  exit_code: null,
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
});

describe('indexById', () => {
  it('resolves every row by its id', () => {
    const rows = [makeSession(3), makeSession(7)];
    const index = indexById(rows);
    expect(index.get(3)).toBe(rows[0]);
    expect(index.get(7)).toBe(rows[1]);
    expect(index.get(9)).toBeUndefined();
  });

  it('returns the first row for a duplicated id, as `find` did', () => {
    const first = makeSession(3, 'active');
    const second = makeSession(3, 'ended');
    expect(indexById([first, second]).get(3)).toBe(first);
  });

  it('reuses the index built for the same array', () => {
    const rows = [makeSession(1)];
    expect(indexById(rows)).toBe(indexById(rows));
  });

  it('refuses an immer draft, whose identity is stable across the writes to it', () => {
    // A draft would cache an index that answers from before the mutation, and
    // is revoked the moment the producer returns.
    expect(() =>
      produce({ rows: [makeSession(1)] }, (d) => {
        indexById(d.rows);
      }),
    ).toThrow(/draft/);
  });
});

/**
 * The property the whole design rests on: the index is derived from the array
 * identity, so it can only be stale if a mutation leaves the identity alone.
 * Immer's copy-on-write is what guarantees it does not, and these assert that
 * against the real store rather than trusting the claim.
 */
describe('the domain store never mutates a list in place', () => {
  it('gives sessions a new identity whenever a row changes', () => {
    useDomainStore.setState({ sessions: [makeSession(1), makeSession(2)] });
    const before = useDomainStore.getState().sessions;
    expect(indexById(before).get(1)?.status).toBe('active');

    useDomainStore.getState().updateSessionStatus(1, 'ended');

    const after = useDomainStore.getState().sessions;
    expect(after).not.toBe(before);
    expect(indexById(after).get(1)?.status).toBe('ended');
  });

  it('gives sessions a new identity when a row is removed', () => {
    useDomainStore.setState({ sessions: [makeSession(1), makeSession(2)] });
    const before = useDomainStore.getState().sessions;

    useDomainStore.getState().removeSession(2);

    const after = useDomainStore.getState().sessions;
    expect(after).not.toBe(before);
    expect(indexById(after).has(2)).toBe(false);
  });

  it('keeps the identity — and so the index — across a scan that changed nothing', () => {
    useDomainStore.setState({ sessions: [makeSession(1), makeSession(2)] });
    const before = useDomainStore.getState().sessions;
    const index = indexById(before);

    useDomainStore.getState().setSessions([makeSession(1), makeSession(2)]);

    // `syncListInPlace` writes only what differs, so a no-op scan costs
    // nothing — this is what keeps the tick from rebuilding every index.
    expect(useDomainStore.getState().sessions).toBe(before);
    expect(indexById(useDomainStore.getState().sessions)).toBe(index);
  });
});
