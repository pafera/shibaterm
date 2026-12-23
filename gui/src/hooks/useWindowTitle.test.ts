import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { Project, Session } from '../types';

const h = vi.hoisted(() => ({
  setTitleCalls: [] as string[],
}));

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: (title: string) => {
      h.setTitleCalls.push(title);
      return Promise.resolve();
    },
  }),
}));

vi.mock('@tauri-apps/api/path', () => ({
  homeDir: async () => '/Users/alice',
}));

import { useWindowTitle } from './useWindowTitle';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: 'demo',
    path: '/Users/alice/code/demo',
    bg_color: null,
    terminal_theme: null,
    discovered: false,
    auto_accept: false,
    transcripts_enabled: null,
    notifications_mode: null,
    created_at: null,
    updated_at: null,
    workspace: null,
    archived: false,
    ...overrides,
  };
}

beforeEach(() => {
  h.setTitleCalls = [];
  useDomainStore.setState({ projects: [project()], sessions: [], supportingTerminals: [] });
  useUiStore.setState({ selection: { kind: 'project', id: 1 } });
});

describe('useWindowTitle', () => {
  // Two legitimate sets on mount: `home` starts '' (the tildify effect has no
  // path yet) and resolves a moment later, changing the title's text both times.
  it('sets the title for the initial selection, then again once home resolves', async () => {
    renderHook(() => useWindowTitle());
    await act(async () => {});
    expect(h.setTitleCalls).toEqual(['demo (/Users/alice/code/demo)', 'demo (~/code/demo)']);
  });

  // Most store updates (session status, activity, progress) don't touch the
  // selected project's name or path, so most passes recompute the identical
  // title — the IPC round trip for those is pure waste.
  it('skips the setTitle IPC when the computed title has not changed', async () => {
    const { rerender } = renderHook(() => useWindowTitle());
    await act(async () => {});
    expect(h.setTitleCalls).toHaveLength(2);

    // A change that doesn't affect the derived title: same project, new array identity.
    act(() => {
      useDomainStore.setState({ projects: [project()] });
    });
    rerender();
    await act(async () => {});
    expect(h.setTitleCalls).toHaveLength(2);
  });

  it('sets the title again once it actually changes', async () => {
    const { rerender } = renderHook(() => useWindowTitle());
    await act(async () => {});
    expect(h.setTitleCalls).toHaveLength(2);

    act(() => {
      useDomainStore.setState({ projects: [project({ name: 'renamed' })] });
    });
    rerender();
    await act(async () => {});
    expect(h.setTitleCalls).toHaveLength(3);
    expect(h.setTitleCalls[2]).toBe('renamed (~/code/demo)');
  });

  // The selected project is what the title names, so a change anywhere else in
  // the session list cannot alter it — and App re-renders with this hook.
  it('does not re-render for a session outside the selected project', async () => {
    useDomainStore.setState({ sessions: [{ id: 2, project_id: 99 } as Session] });
    const counter = { renders: 0 };
    renderHook(() => {
      counter.renders += 1;
      useWindowTitle();
    });
    await act(async () => {});
    counter.renders = 0;

    act(() => {
      useDomainStore.getState().updateSessionTitle(2, 'renamed');
    });

    expect(counter.renders).toBe(0);
  });
});
