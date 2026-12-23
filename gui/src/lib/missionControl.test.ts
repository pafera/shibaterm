import { describe, it, expect } from 'vitest';
import {
  sortLiveSessionsWaitingFirst,
  resolveStateEnteredMs,
  formatTimeInState,
} from './missionControl';
import { Session } from '../types';

// Crafts a session row with sensible defaults so the test body can focus on
// just the fields it cares about (id, project_id, status, started_at).
const makeSession = (
  id: number,
  projectId: number,
  status: Session['status'] = 'active',
  started_at = '2026-01-01T00:00:00Z',
): Session => ({
  id,
  project_id: projectId,
  status,
  tool: 'claude',
  external_id: null,
  cwd: '/x',
  pid: null,
  pane_id: null,
  bg_color: null,
  started_at,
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

// Maps project ids to human names so the comparator has stable strings to sort.
const NAMES: Record<number, string> = {
  10: 'Alpha',
  20: 'Bravo',
  30: 'Charlie',
};
const projectName = (id: number): string => NAMES[id] ?? '';

describe('sortLiveSessionsWaitingFirst', () => {
  it('puts waiting sessions ahead of active regardless of input order', () => {
    const sessions = [
      makeSession(1, 10, 'active'),
      makeSession(2, 20, 'waiting'),
      makeSession(3, 30, 'active'),
      makeSession(4, 10, 'waiting'),
    ];
    const result = sortLiveSessionsWaitingFirst(sessions, projectName);
    expect(result.map((s) => s.status)).toEqual(['waiting', 'waiting', 'active', 'active']);
  });

  it('sorts by project name within each status group', () => {
    const sessions = [
      makeSession(1, 30, 'waiting'), // Charlie
      makeSession(2, 10, 'waiting'), // Alpha
      makeSession(3, 20, 'active'), // Bravo
      makeSession(4, 10, 'active'), // Alpha
    ];
    const result = sortLiveSessionsWaitingFirst(sessions, projectName);
    // Waiting group sorted Alpha, Charlie; active group sorted Alpha, Bravo.
    expect(result.map((s) => s.id)).toEqual([2, 1, 4, 3]);
  });

  it('filters out ended and crashed sessions', () => {
    const sessions = [
      makeSession(1, 10, 'active'),
      makeSession(2, 20, 'ended'),
      makeSession(3, 30, 'crashed'),
      makeSession(4, 10, 'waiting'),
    ];
    const result = sortLiveSessionsWaitingFirst(sessions, projectName);
    expect(result.map((s) => s.id)).toEqual([4, 1]);
    expect(result.every((s) => s.status === 'active' || s.status === 'waiting')).toBe(true);
  });

  it('does not mutate the input array', () => {
    const sessions = [
      makeSession(1, 10, 'active'),
      makeSession(2, 20, 'waiting'),
      makeSession(3, 30, 'active'),
    ];
    const snapshot = [...sessions];
    const result = sortLiveSessionsWaitingFirst(sessions, projectName);
    // Original array preserves its element order and identities.
    expect(sessions).toEqual(snapshot);
    expect(sessions[0]).toBe(snapshot[0]);
    // Result is a new array, not the same reference.
    expect(result).not.toBe(sessions);
  });
});

describe('resolveStateEnteredMs', () => {
  it('returns the recorded stamp when present', () => {
    const session = makeSession(7, 10);
    const stamp = resolveStateEnteredMs(session, { 7: 1234567890 });
    expect(stamp).toBe(1234567890);
  });

  it('honors a 0 stamp rather than falling back', () => {
    const session = makeSession(7, 10, 'active', '2026-01-01T00:00:00Z');
    const stamp = resolveStateEnteredMs(session, { 7: 0 });
    expect(stamp).toBe(0);
  });

  it('falls back to parsed started_at when no stamp exists', () => {
    const started = '2026-01-01T00:00:00Z';
    const session = makeSession(7, 10, 'active', started);
    const stamp = resolveStateEnteredMs(session, {});
    expect(stamp).toBe(new Date(started).getTime());
  });
});

describe('formatTimeInState', () => {
  it('formats sub-minute durations as seconds', () => {
    expect(formatTimeInState(5000)).toBe('5s');
  });

  it('formats minutes with a seconds remainder', () => {
    expect(formatTimeInState(125000)).toBe('2m 5s');
  });

  it('drops the seconds when the remainder is zero', () => {
    expect(formatTimeInState(120000)).toBe('2m');
  });

  it('formats durations over an hour as hours and minutes', () => {
    expect(formatTimeInState(3840000)).toBe('1h 4m');
  });

  it('clamps negative input to 0s', () => {
    expect(formatTimeInState(-5000)).toBe('0s');
  });
});
