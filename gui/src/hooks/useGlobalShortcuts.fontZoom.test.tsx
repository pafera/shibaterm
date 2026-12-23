// @vitest-environment jsdom
import { fireEvent, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { useGlobalShortcuts } from './useGlobalShortcuts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve()) }));

describe('terminal font zoom', () => {
  it('Cmd/Ctrl = - 0 change the size and save once', () => {
    vi.useFakeTimers();
    renderHook(() => useGlobalShortcuts({} as never));
    const mac = /mac/i.test(navigator.userAgent);
    const press = (code: string) =>
      fireEvent.keyDown(window, { code, metaKey: mac, ctrlKey: !mac });
    const size = () => useDomainStore.getState().appearance.font_size;
    press('Equal');
    expect(size()).toBe(14);
    press('Minus');
    press('Minus');
    expect(size()).toBe(12);
    press('Digit0');
    expect(size()).toBe(13);
    press('Equal');
    vi.advanceTimersByTime(300);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('save_appearance', {
      appearance: useDomainStore.getState().appearance,
    });
    vi.useRealTimers();
  });
});
