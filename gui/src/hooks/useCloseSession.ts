import { useCallback, useRef } from 'react';
import { closeSessionImpl } from '../lib/closeSessionImpl';

export function useCloseSession() {
  const inFlight = useRef(new Set<number>());

  return useCallback(async (sessionId: number) => {
    if (inFlight.current.has(sessionId)) return;
    inFlight.current.add(sessionId);
    try {
      await closeSessionImpl(sessionId);
    } finally {
      inFlight.current.delete(sessionId);
    }
  }, []); // stable — closeSessionImpl reads live state via getState()
}
