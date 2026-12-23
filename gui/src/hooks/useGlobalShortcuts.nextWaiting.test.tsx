// @vitest-environment jsdom
import { fireEvent, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { useGlobalShortcuts } from './useGlobalShortcuts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve([])) }));

describe('next_waiting', () => {
  it('visits waiting sessions oldest first and uncovers the tab', async () => {
    const at = (id: number, day: number) => ({
      id,
      project_id: 1,
      status: 'waiting',
      started_at: `2026-01-0${day}T00:00:00Z`,
    });
    useDomainStore.setState({
      sessions: [at(1, 3), at(2, 1), at(3, 2)] as never,
      stateEnteredAt: {},
    });
    useUiStore.setState({ attentionInboxActive: true, activeTabId: null });
    renderHook(() => useGlobalShortcuts({} as never));
    const mac = /mac/i.test(navigator.userAgent);
    for (const expected of [2, 3, 1, 2]) {
      fireEvent.keyDown(window, { code: 'KeyJ', metaKey: mac, ctrlKey: !mac, shiftKey: true });
      await waitFor(() => expect(useUiStore.getState().activeTabId).toBe(expected));
    }
    expect(useUiStore.getState().attentionInboxActive).toBe(false);
  });
});
