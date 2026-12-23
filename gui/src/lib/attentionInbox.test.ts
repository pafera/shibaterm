import { describe, it, expect } from 'vitest';
import { sortWaitingOldestFirst } from './attentionInbox';
import type { Session } from '../types';

const session = (id: number, status: Session['status'] = 'waiting'): Session =>
  ({
    id,
    project_id: 1,
    tool: 'claude-code',
    status,
    started_at: '2026-08-01T00:00:00Z',
  }) as Session;

describe('sortWaitingOldestFirst', () => {
  it('orders waiting sessions oldest-entered-state first', () => {
    const sessions = [session(1), session(2), session(3)];
    const stateEnteredAt = { 1: 3000, 2: 1000, 3: 2000 };
    const sorted = sortWaitingOldestFirst(sessions, stateEnteredAt);
    expect(sorted.map((s) => s.id)).toEqual([2, 3, 1]);
  });

  it('excludes active/ended/crashed sessions even when asked to sort them', () => {
    const sessions = [session(1, 'active'), session(2, 'waiting'), session(3, 'ended')];
    const sorted = sortWaitingOldestFirst(sessions, {});
    expect(sorted.map((s) => s.id)).toEqual([2]);
  });

  it('falls back to started_at, then breaks ties by id, for a session with no recorded state-entry stamp', () => {
    const sessions = [session(2), session(1)];
    const sorted = sortWaitingOldestFirst(sessions, {});
    expect(sorted.map((s) => s.id)).toEqual([1, 2]);
  });

  it('does not mutate its input', () => {
    const sessions = [session(2), session(1)];
    sortWaitingOldestFirst(sessions, { 1: 500, 2: 100 });
    expect(sessions.map((s) => s.id)).toEqual([2, 1]);
  });
});
