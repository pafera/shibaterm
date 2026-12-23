import { describe, it, expect } from 'vitest';
import { computeVisibleTabs } from './selection';
import { Session, SupportingTerminal } from '../types';

const session = (id: number, projectId: number, status: Session['status'] = 'active'): Session => ({
  id,
  project_id: projectId,
  status,
  tool: 'claude',
  external_id: null,
  cwd: '/x',
  pid: null,
  pane_id: null,
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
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

const term = (id: number, sessionId: number): SupportingTerminal => ({
  id,
  session_id: sessionId,
  pty_key: `t${id}`,
  label: '',
  created_at: '2026-01-01T00:00:00Z',
});

describe('computeVisibleTabs', () => {
  it('filters out tabs whose session is not live', () => {
    const sessions = [session(1, 10, 'active'), session(2, 10, 'ended')];
    const result = computeVisibleTabs([1, 2], sessions, [], null, new Set());
    expect(result).toEqual([1]);
  });

  it('keeps supporting-terminal tabs whose row exists', () => {
    const sessions = [session(1, 10, 'active')];
    const terminals = [term(5, 1)];
    const result = computeVisibleTabs([1, -5], sessions, terminals, null, new Set());
    expect(result).toEqual([1, -5]);
  });

  it('drops supporting-terminal tabs whose row no longer exists', () => {
    const sessions = [session(1, 10, 'active')];
    const result = computeVisibleTabs([1, -99], sessions, [], null, new Set());
    expect(result).toEqual([1]);
  });

  it('filters by project when selectedProjectId is set', () => {
    const sessions = [session(1, 10, 'active'), session(2, 20, 'active')];
    const result = computeVisibleTabs([1, 2], sessions, [], 20, new Set());
    expect(result).toEqual([2]);
  });

  it('keeps a restored (dormant) session tab whose id is in restoredSessionIds', () => {
    const sessions = [session(1, 10, 'active'), session(2, 10, 'crashed'), session(3, 10, 'ended')];
    const result = computeVisibleTabs([1, 2, 3], sessions, [], null, new Set([2]));
    expect(result).toEqual([1, 2]);
  });

  it('returns all live tabs when selectedProjectId is null', () => {
    const sessions = [session(1, 10, 'active'), session(2, 20, 'active')];
    const result = computeVisibleTabs([1, 2], sessions, [], null, new Set());
    expect(result).toEqual([1, 2]);
  });

  it('preserves input order', () => {
    const sessions = [session(1, 10, 'active'), session(2, 10, 'active'), session(3, 10, 'active')];
    const result = computeVisibleTabs([3, 1, 2], sessions, [], 10, new Set());
    expect(result).toEqual([3, 1, 2]);
  });
});
