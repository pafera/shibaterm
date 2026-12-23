import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';
import { emitDomainEvent } from './domainEvents';

// A map added to `forEachSessionKeyedMap` (ui.ts) without wiring it into
// `session-removed` keeps that session's data alive forever — including
// full prompt text (`clearedPromptQueues`). This test enumerates every
// session-keyed field so a new one is caught here, not by an audit.
describe('session-removed prunes every session-keyed UI map', () => {
  const sessionId = 42;

  beforeEach(() => {
    useUiStore.setState({
      pendingRestoreResume: [sessionId],
      restoreResumeFailures: { [sessionId]: 'boom' },
      reapedSessions: { [sessionId]: 5 },
      promptQueues: { [sessionId]: ['do the thing'] },
      promptDeliveryFailures: { [sessionId]: 2 },
      clearedPromptQueues: { [sessionId]: ['cleared prompt'] },
      selection: { kind: 'session', id: sessionId },
    });
  });

  it('drops the session from every map, and clears a matching selection', () => {
    emitDomainEvent({ type: 'session-removed', sessionId });

    const s = useUiStore.getState();
    expect(s.pendingRestoreResume).not.toContain(sessionId);
    expect(s.restoreResumeFailures[sessionId]).toBeUndefined();
    expect(s.reapedSessions[sessionId]).toBeUndefined();
    expect(s.promptQueues[sessionId]).toBeUndefined();
    expect(s.promptDeliveryFailures[sessionId]).toBeUndefined();
    expect(s.clearedPromptQueues[sessionId]).toBeUndefined();
    expect(s.selection).toEqual({ kind: 'none' });
  });
});
