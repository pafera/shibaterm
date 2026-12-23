import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const invokeMock = vi.fn().mockResolvedValue({});
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import ActiveSessionList from './ActiveSessionList';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { Project, Session } from '../../types';

const project: Project = {
  id: 1,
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

const session = (id: number, overrides: Partial<Session> = {}): Session => ({
  id,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/x',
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
  ...overrides,
});

const noop = () => {};

const renderList = (sessions: Session[]) =>
  render(
    <ActiveSessionList
      sessions={sessions}
      projectById={new Map([[1, project]])}
      dormantSessionIds={new Set()}
      duplicateNames={new Set()}
      aiToolBySession={new Map()}
      terminalsBySession={new Map()}
      selectedSessionId={null}
      onResume={noop}
      onClose={noop}
      onResumeTerminal={noop}
      onCloseTerminal={noop}
      onBroadcast={noop}
    />,
  );

describe('ActiveSessionList', () => {
  beforeEach(() => {
    invokeMock.mockClear();
    invokeMock.mockResolvedValue({});
    useUiStore.setState({ bulkSelection: [], hideTranscriptMissing: false });
    useDomainStore.setState({
      progressBySession: {},
      activityBySession: {},
      unreadSessions: {},
    });
  });

  describe('missing-transcript filter', () => {
    it('carries no toggle when nothing is missing', () => {
      renderList([session(1), session(2)]);
      expect(screen.queryByRole('button', { name: /gone/ })).toBeNull();
    });

    it('hides flagged rows once toggled, and shows the count', () => {
      renderList([session(1), session(2, { transcript_missing: true, pending_approval: null })]);

      expect(screen.getAllByRole('listitem')).toHaveLength(2);
      fireEvent.click(screen.getByRole('button', { name: 'Hide gone (1)' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(1);

      fireEvent.click(screen.getByRole('button', { name: 'Show gone (1)' }));
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
    });

    it('drops a hidden row out of the bulk selection', () => {
      renderList([session(1), session(2, { transcript_missing: true, pending_approval: null })]);
      act(() => useUiStore.getState().setBulkSelection([1, 2]));
      fireEvent.click(screen.getByRole('button', { name: 'Hide gone (1)' }));
      expect(screen.getByText('1 selected')).toBeInTheDocument();
    });
  });

  describe('bulk tagging', () => {
    it('is absent until something is ticked', () => {
      renderList([session(1), session(2)]);
      expect(screen.queryByRole('button', { name: /Tag \d+ selected sessions/ })).toBeNull();
    });

    it('tags every ticked session in one call', async () => {
      renderList([session(1), session(2), session(3)]);
      act(() => useUiStore.getState().setBulkSelection([1, 3]));

      fireEvent.click(await screen.findByRole('button', { name: 'Tag 2 selected sessions' }));
      const input = screen.getByLabelText('Tag for selected sessions');
      fireEvent.change(input, { target: { value: 'Auth Refactor' } });
      fireEvent.keyDown(input, { key: 'Enter' });

      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(invokeMock).toHaveBeenCalledWith('set_sessions_tags', {
        sessionIds: [1, 3],
        tags: ['auth-refactor'],
      });
    });

    it('does not call the backend for an empty draft', () => {
      renderList([session(1)]);
      act(() => useUiStore.getState().setBulkSelection([1]));

      fireEvent.click(screen.getByRole('button', { name: 'Tag 1 selected sessions' }));
      fireEvent.keyDown(screen.getByLabelText('Tag for selected sessions'), { key: 'Enter' });

      expect(invokeMock).not.toHaveBeenCalled();
    });
  });

  describe('bulk broadcast', () => {
    it('opens broadcast with exactly the checked, on-screen sessions', () => {
      const onBroadcast = vi.fn();
      render(
        <ActiveSessionList
          sessions={[session(1), session(2), session(3)]}
          projectById={new Map([[1, project]])}
          dormantSessionIds={new Set()}
          duplicateNames={new Set()}
          aiToolBySession={new Map()}
          terminalsBySession={new Map()}
          selectedSessionId={null}
          onResume={noop}
          onClose={noop}
          onResumeTerminal={noop}
          onCloseTerminal={noop}
          onBroadcast={onBroadcast}
        />,
      );
      act(() => useUiStore.getState().setBulkSelection([1, 3]));

      fireEvent.click(
        screen.getByRole('button', { name: 'Broadcast a prompt to 2 selected sessions' }),
      );

      expect(onBroadcast).toHaveBeenCalledWith([1, 3]);
    });
  });
});
