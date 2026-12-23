import { describe, it, expect } from 'vitest';
import { overviewGridColumns, describeTab } from './overview';
import { Session, SupportingTerminal, Project } from '../types';

// Minimal fixtures so each test body focuses on the fields it exercises.
const makeSession = (
  id: number,
  projectId: number,
  status: Session['status'] = 'active',
  tool: Session['tool'] = 'claude-code',
): Session => ({
  id,
  project_id: projectId,
  status,
  tool,
  external_id: null,
  cwd: '/x',
  pid: null,
  pane_id: null,
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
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

const makeTerminal = (id: number, sessionId: number, label = ''): SupportingTerminal => ({
  id,
  session_id: sessionId,
  pty_key: `pty-${id}`,
  label,
  created_at: '2026-01-01T00:00:00Z',
});

const makeProject = (id: number, name: string): Project => ({
  id,
  name,
  path: `/repos/${name}`,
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

describe('overviewGridColumns', () => {
  it('never returns fewer than 1 column, even for empty/negative counts', () => {
    expect(overviewGridColumns(0)).toBe(1);
    expect(overviewGridColumns(1)).toBe(1);
    expect(overviewGridColumns(-3)).toBe(1);
  });

  it('keeps the grid close to square via ceil(sqrt(n))', () => {
    expect(overviewGridColumns(2)).toBe(2);
    expect(overviewGridColumns(3)).toBe(2);
    expect(overviewGridColumns(4)).toBe(2);
    expect(overviewGridColumns(5)).toBe(3);
    expect(overviewGridColumns(9)).toBe(3);
    expect(overviewGridColumns(10)).toBe(4);
    expect(overviewGridColumns(16)).toBe(4);
    expect(overviewGridColumns(17)).toBe(5);
  });
});

describe('describeTab', () => {
  const projects = [makeProject(1, 'Alpha'), makeProject(2, 'Bravo')];
  const sessions = [makeSession(10, 1, 'active', 'claude-code'), makeSession(20, 2, 'waiting')];
  const terminals = [makeTerminal(5, 10, 'vim src/main.rs'), makeTerminal(6, 10)];

  it('describes a session tab (positive id) with its tool, project, and status', () => {
    const d = describeTab(10, sessions, terminals, projects);
    expect(d).toMatchObject({
      tabId: 10,
      projectName: 'Alpha',
      tool: 'claude-code',
      label: null,
      isTerminal: false,
      status: 'active',
    });
  });

  it('describes a terminal tab (negative id) via its parent session', () => {
    const d = describeTab(-5, sessions, terminals, projects);
    expect(d).toMatchObject({
      tabId: -5,
      projectName: 'Alpha',
      tool: null,
      label: 'vim src/main.rs',
      isTerminal: true,
      status: 'active',
    });
  });

  it('falls back to a placeholder label for an unlabeled terminal', () => {
    const d = describeTab(-6, sessions, terminals, projects);
    expect(d.label).toBe('terminal 6');
  });

  it('degrades gracefully when the backing record is missing', () => {
    const session = describeTab(999, sessions, terminals, projects);
    expect(session).toMatchObject({ projectName: 'Unknown', tool: null, status: null });
    const terminal = describeTab(-999, sessions, terminals, projects);
    expect(terminal).toMatchObject({
      projectName: 'Unknown',
      isTerminal: true,
      label: 'terminal 999',
      status: null,
    });
  });
});
