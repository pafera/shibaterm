import { describe, it, expect } from 'vitest';
import { countRemoteSessions, formatRemoteSessionCount } from './remoteSessionCount';
import type { Session } from '../types';

const mockSession = (overrides: Partial<Session> = {}): Session => ({
  id: 1,
  project_id: 1,
  tool: 'bash',
  pane_id: null,
  pid: null,
  cwd: '/home/user',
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

describe('countRemoteSessions', () => {
  it('counts sessions with non-empty remote_host and active status', () => {
    const sessions: Session[] = [
      mockSession({ id: 1, remote_host: 'ssh.example.com', status: 'active' }),
      mockSession({ id: 2, remote_host: 'server.example.com', status: 'waiting' }),
      mockSession({ id: 3, remote_host: null, status: 'active' }),
    ];
    expect(countRemoteSessions(sessions)).toBe(2);
  });

  it('excludes ended sessions', () => {
    const sessions: Session[] = [
      mockSession({ id: 1, remote_host: 'ssh.example.com', status: 'active' }),
      mockSession({ id: 2, remote_host: 'server.example.com', status: 'ended' }),
    ];
    expect(countRemoteSessions(sessions)).toBe(1);
  });

  it('excludes crashed sessions', () => {
    const sessions: Session[] = [
      mockSession({ id: 1, remote_host: 'ssh.example.com', status: 'active' }),
      mockSession({ id: 2, remote_host: 'server.example.com', status: 'crashed' }),
    ];
    expect(countRemoteSessions(sessions)).toBe(1);
  });

  it('excludes sessions with empty remote_host', () => {
    const sessions: Session[] = [
      mockSession({ id: 1, remote_host: 'ssh.example.com', status: 'active' }),
      mockSession({ id: 2, remote_host: '', status: 'active' }),
      mockSession({ id: 3, remote_host: null, status: 'active' }),
    ];
    expect(countRemoteSessions(sessions)).toBe(1);
  });

  it('returns 0 for empty list', () => {
    expect(countRemoteSessions([])).toBe(0);
  });

  it('returns 0 when no sessions have remote_host', () => {
    const sessions: Session[] = [
      mockSession({ id: 1, remote_host: null, status: 'active' }),
      mockSession({ id: 2, remote_host: null, status: 'waiting' }),
    ];
    expect(countRemoteSessions(sessions)).toBe(0);
  });
});

describe('formatRemoteSessionCount', () => {
  it('formats 1 remote session', () => {
    expect(formatRemoteSessionCount(1)).toBe('1 session running on remote host');
  });

  it('formats multiple remote sessions', () => {
    expect(formatRemoteSessionCount(2)).toBe('2 sessions running on remote hosts');
    expect(formatRemoteSessionCount(5)).toBe('5 sessions running on remote hosts');
  });

  it('returns empty string for 0 sessions', () => {
    expect(formatRemoteSessionCount(0)).toBe('');
  });
});
