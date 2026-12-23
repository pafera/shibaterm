import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';
import { emitDomainEvent } from './domainEvents';

// Reopen-closed-tab history. Both ways it can go wrong are silent: an id that
// outlives its session (the reopen lands on nothing), and a pop that does not
// remove (the next chord press retries the same dead end forever).
describe('recentlyClosed', () => {
  beforeEach(() => {
    useUiStore.setState({ recentlyClosed: [] });
  });

  it('pops the newest entry and leaves the rest', () => {
    useUiStore.setState({ recentlyClosed: [9, 7] });

    expect(useUiStore.getState().popRecentlyClosed()).toBe(9);
    expect(useUiStore.getState().recentlyClosed).toEqual([7]);
    expect(useUiStore.getState().popRecentlyClosed()).toBe(7);
    expect(useUiStore.getState().popRecentlyClosed()).toBeUndefined();
  });

  it('drops an entry whose session was removed', () => {
    useUiStore.setState({ recentlyClosed: [9, 7] });

    emitDomainEvent({ type: 'session-removed', sessionId: 9 });

    expect(useUiStore.getState().recentlyClosed).toEqual([7]);
  });
});
