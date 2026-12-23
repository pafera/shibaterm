import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';
import { useDomainStore } from './domain';
import type { Project, Session } from '../types';

// A project delete removes N sessions with one event, while a session delete
// removes one. Both must forget the same per-session UI records: undo-delete
// restores the same ids, so a surviving queue or dormant flag is inherited by
// the restored row.

const project: Project = {
  id: 10,
  name: 'shibaterm',
  path: '/repos/shibaterm',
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
};

const session = (id: number): Session => ({
  id,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/shibaterm',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status: 'active',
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

beforeEach(() => {
  useDomainStore.setState({ projects: [project], sessions: [session(5), session(6)] });
  useUiStore.setState({
    promptQueues: {},
    pendingRestoreResume: [],
    bulkSelection: [],
    restoreResumeFailures: {},
  });
});

describe('project-removed', () => {
  it('forgets every UI record of its sessions', () => {
    useUiStore.getState().enqueuePrompt(5, 'run the tests');
    useUiStore.setState({
      pendingRestoreResume: [5],
      bulkSelection: [5, 6],
      restoreResumeFailures: { 5: 'y' },
    });

    useDomainStore.getState().removeProject(10);

    const s = useUiStore.getState();
    expect(s.promptQueues[5]).toBeUndefined();
    expect(s.pendingRestoreResume).toEqual([]);
    expect(s.bulkSelection).toEqual([]);
    expect(s.restoreResumeFailures[5]).toBeUndefined();
  });
});

describe('session-removed', () => {
  it('drops the session from the bulk selection', () => {
    useUiStore.setState({ bulkSelection: [5, 6] });

    useDomainStore.getState().removeSession(5);

    expect(useUiStore.getState().bulkSelection).toEqual([6]);
  });
});
