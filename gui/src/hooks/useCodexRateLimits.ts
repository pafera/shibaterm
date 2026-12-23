import { useState } from 'react';
import { useTauriListenerEffect } from './useTauriListenerEffect';
import type { SessionRateLimitsEvent } from './tauriEventTypes';
import type { RateLimits } from '../types';

/**
 * The most recent Codex plan rate-limit windows any live session reported.
 *
 * A Codex plan's limits are account-wide, so any session's report describes
 * the same meter — the latest wins. In memory only, never persisted: the
 * windows reset on their own schedule. `null` until a Codex session reports
 * one, which is why the status bar renders nothing rather than a zeroed meter.
 */
export function useCodexRateLimits(): RateLimits | null {
  const [limits, setLimits] = useState<RateLimits | null>(null);
  useTauriListenerEffect((register) => {
    register<SessionRateLimitsEvent>('session_rate_limits_changed', (event) => {
      setLimits(event.payload.rate_limits);
    });
  });
  return limits;
}
