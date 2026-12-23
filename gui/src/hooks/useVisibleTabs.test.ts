import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useVisibleTabs } from './useVisibleTabs';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Project, Session } from '../types';

// App derives its whole layout from this hook, and every non-memo child of App
// re-renders with it. So a store write that cannot change the answer must not
// commit: subscribing to the raw `sessions` array made every field change of
// any session — including ones in other projects — re-derive it.

const project = (id: number): Project => ({
  id,
  name: `p${id}`,
  path: `/repos/p${id}`,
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
});

const session = (id: number, projectId: number, status: Session['status']): Session => ({
  id,
  project_id: projectId,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: `/repos/p${projectId}`,
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: null,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
});

/** Renders the hook and reports how many times its consumer has committed. */
function mountCounted() {
  const counter = { renders: 0 };
  const view = renderHook(() => {
    counter.renders += 1;
    return useVisibleTabs();
  });
  counter.renders = 0;
  return { ...view, counter };
}

beforeEach(() => {
  useDomainStore.setState({
    projects: [project(10), project(99)],
    sessions: [session(1, 10, 'active'), session(2, 99, 'active')],
    supportingTerminals: [],
    activeTabs: [1, 2],
  });
  useUiStore.setState({ selection: { kind: 'project', id: 10 }, pendingRestoreResume: [] });
});

describe('useVisibleTabs', () => {
  it('shows the selected project’s live tabs', () => {
    const { result } = renderHook(() => useVisibleTabs());
    expect(result.current).toEqual({ visibleTabs: [1], selectedProjectId: 10 });
  });

  it('does not commit when a session off screen changes', () => {
    const { counter } = mountCounted();

    act(() => {
      useDomainStore.getState().updateSessionTitle(2, 'renamed');
    });

    expect(counter.renders).toBe(0);
  });

  it('commits when a visible tab stops being live', () => {
    const { counter, result } = mountCounted();

    act(() => {
      useDomainStore.getState().updateSessionStatus(1, 'ended');
    });

    expect(counter.renders).toBeGreaterThan(0);
    expect(result.current.visibleTabs).toEqual([]);
  });
});
