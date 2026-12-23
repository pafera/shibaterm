import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  /** Registered Tauri event handlers by name, so a test can fire one. */
  listeners: {} as Record<string, (event: { payload: unknown }) => void>,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    h.listeners[event] = handler;
    return () => {
      delete h.listeners[event];
    };
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

import { useCodexRateLimits } from './useCodexRateLimits';

describe('useCodexRateLimits', () => {
  it('is null until a Codex session reports its plan windows', () => {
    const { result } = renderHook(() => useCodexRateLimits());
    expect(result.current).toBeNull();
  });

  it('keeps the most recent reported windows', () => {
    const { result } = renderHook(() => useCodexRateLimits());
    act(() => {
      h.listeners['session_rate_limits_changed']?.({
        payload: {
          session_id: 1,
          rate_limits: {
            primary: { used_percent: 4, window_minutes: 300, resets_at: 1776255257 },
            secondary: null,
          },
        },
      });
    });
    expect(result.current?.primary?.used_percent).toBe(4);

    act(() => {
      h.listeners['session_rate_limits_changed']?.({
        payload: {
          session_id: 2,
          rate_limits: {
            primary: { used_percent: 9, window_minutes: 300, resets_at: 1776255257 },
            secondary: null,
          },
        },
      });
    });
    expect(result.current?.primary?.used_percent).toBe(9);
  });
});
