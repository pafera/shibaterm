import { describe, it, expect, beforeEach } from 'vitest';
import { useDomainStore } from './domain';

describe('setSessionActivity merges rather than replaces', () => {
  beforeEach(() => {
    useDomainStore.setState({ activityBySession: {} });
  });

  it('keeps an activity event that fired before hydration resolved', () => {
    // The event arrives first — this is exactly the race in the finding.
    useDomainStore.getState().updateSessionActivity(42, {
      kind: 'awaiting_input',
      detail: 'permission',
    });

    // Hydration lands after, carrying stale data for the same session.
    useDomainStore.getState().setSessionActivity({
      42: { kind: 'thinking', detail: 'stale' },
      99: { kind: 'thinking', detail: 'planning' },
    });

    const map = useDomainStore.getState().activityBySession;
    // The event wins for 42 — it fired after the hydration was issued and
    // therefore reflects a newer state than the snapshot.
    expect(map[42]?.kind).toBe('awaiting_input');
    expect(map[42]?.detail).toBe('permission');
    // Session 99 comes only from hydration, so it lands as-is.
    expect(map[99]?.kind).toBe('thinking');
  });

  it('populates every hydrated session when nothing raced it', () => {
    useDomainStore.getState().setSessionActivity({
      1: { kind: 'thinking', detail: 'planning' },
      2: { kind: 'running_tool', detail: 'grep' },
    });
    const map = useDomainStore.getState().activityBySession;
    expect(new Set(Object.keys(map))).toEqual(new Set(['1', '2']));
  });
});
