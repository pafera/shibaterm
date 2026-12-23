import { describe, it, expect } from 'vitest';
import { broadcastPrompt, broadcastTargets } from './broadcastPrompt';
import type { Session, ToolCapabilities } from '../types';

const session = (over: Partial<Session> = {}): Session =>
  ({ id: 1, tool: 'claude-code', status: 'waiting', ...over }) as Session;

const caps = (
  over: Partial<Record<string, Partial<ToolCapabilities>>> = {},
): Map<string, ToolCapabilities> =>
  new Map(
    Object.entries({
      'claude-code': { id: 'claude-code', display_name: 'Claude Code', authoritative_state: true },
      ...over,
    }) as [string, ToolCapabilities][],
  );

describe('broadcastTargets', () => {
  it('includes only waiting sessions', () => {
    const sessions = [session({ id: 1, status: 'waiting' }), session({ id: 2, status: 'active' })];
    expect(broadcastTargets(sessions, caps()).map((s) => s.id)).toEqual([1]);
  });

  it('excludes a shell — nothing to turn-gate a queue on', () => {
    const sessions = [session({ id: 1, tool: 'shell', status: 'waiting' })];
    expect(broadcastTargets(sessions, caps())).toEqual([]);
  });

  it('excludes a tool whose status is guessed rather than read', () => {
    const sessions = [session({ id: 1, tool: 'pi', status: 'waiting' })];
    const m = caps({ pi: { id: 'pi', display_name: 'pi', authoritative_state: false } });
    expect(broadcastTargets(sessions, m)).toEqual([]);
  });
});

describe('broadcastPrompt', () => {
  it('enqueues into every session and reports what succeeded', () => {
    const calls: [number, string][] = [];
    const result = broadcastPrompt('run the tests', [1, 2, 3], (id, text) => {
      calls.push([id, text]);
      return null;
    });
    expect(result).toEqual({ delivered: [1, 2, 3], failed: [] });
    expect(calls).toEqual([
      [1, 'run the tests'],
      [2, 'run the tests'],
      [3, 'run the tests'],
    ]);
  });

  it('keeps going past a failure and reports it separately', () => {
    const result = broadcastPrompt('go', [1, 2], (id) => (id === 2 ? 'queue full' : null));
    expect(result.delivered).toEqual([1]);
    expect(result.failed).toEqual([{ sessionId: 2, error: 'queue full' }]);
  });
});
