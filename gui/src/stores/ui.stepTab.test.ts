import { describe, it, expect, beforeEach } from 'vitest';
import type { Session } from '../types';
import { useDomainStore } from './domain';
import { useUiStore } from './ui';

const session = (id: number, project_id: number): Session => ({
  id,
  project_id,
  tool: 'shell',
  pane_id: null,
  pid: null,
  cwd: '/',
  bg_color: null,
  started_at: '2026-09-05T00:00:00Z',
  ended_at: null,
  status: 'active',
  external_id: null,
  title: `s${id}`,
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

describe('stepTab across projects', () => {
  beforeEach(() => {
    useDomainStore.setState({
      sessions: [session(1, 10), session(2, 10), session(3, 20), session(4, 20)],
      supportingTerminals: [],
      activeTabs: [1, 2, 3, 4],
    });
    useUiStore.setState({
      activeTabId: null,
      splitPanes: [],
      selection: { kind: 'project', id: 10 },
      lastActiveTabByProject: {},
    });
  });

  it('moves selection to the stepped-to tab’s project so the strip does not strand it', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(2);
    expect(useUiStore.getState().selection).toEqual({ kind: 'project', id: 10 });

    // Step forward from alpha's last tab into beta's set.
    useUiStore.getState().stepTab(1);

    expect(useUiStore.getState().activeTabId).toBe(3);
    expect(useUiStore.getState().selection).toEqual({ kind: 'project', id: 20 });
  });

  it('leaves the selection alone when the stepped-to tab is in the same project', () => {
    const ui = useUiStore.getState();
    ui.setActiveTab(1);
    useUiStore.getState().stepTab(1);
    expect(useUiStore.getState().activeTabId).toBe(2);
    expect(useUiStore.getState().selection).toEqual({ kind: 'project', id: 10 });
  });
});
