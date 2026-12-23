import { describe, it, expect, vi, beforeEach } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Session, SupportingTerminal } from '../types';
import { useDomainStore } from '../stores/domain';
import { resumeSessionAndSelect } from './sessions';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);

const session = (overrides: Partial<Session> = {}): Session => ({
  id: 100,
  project_id: 1,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/p',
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

const terminal = (overrides: Partial<SupportingTerminal> = {}): SupportingTerminal => ({
  id: 1,
  session_id: 100,
  pty_key: 'pty-shell-100',
  label: '',
  created_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

describe('resumeSessionAndSelect', () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    useDomainStore.setState({
      sessions: [],
      supportingTerminals: [],
      activeTabs: [],
    });
  });

  it('reseeds the store with supporting terminals fetched from the DB when resuming an ended session', async () => {
    // Simulates the state after a session was closed in-app via closeSessionImpl:
    // the DB still has the supporting_terminals rows, but the in-memory store
    // was wiped. Without the DB re-fetch in resumeSessionAndSelect, the App.tsx
    // selection effect can't find the terminals to reopen.
    const dbTerminals = [terminal({ id: 1 }), terminal({ id: 2 })];
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'resume_session') return { lost_conversation: false };
      if (cmd === 'list_supporting_terminals') return dbTerminals;
      throw new Error(`unexpected invoke: ${cmd}`);
    });

    const actions = {
      openTab: vi.fn(),
      setSelection: vi.fn(),
      upsertSession: vi.fn(),
      setSupportingTerminals: vi.fn(),
    };

    await resumeSessionAndSelect(session({ status: 'ended' }), actions);

    // `autoAcceptOverride: null` is the "inherit the project setting" case —
    // the argument is always sent so the backend never has to distinguish a
    // missing key from an explicit inherit.
    expect(mockedInvoke).toHaveBeenCalledWith('resume_session', {
      sessionId: 100,
      autoAcceptOverride: null,
    });
    expect(mockedInvoke).toHaveBeenCalledWith('list_supporting_terminals', { sessionId: 100 });
    expect(actions.setSupportingTerminals).toHaveBeenCalledWith(dbTerminals);
    expect(actions.openTab).toHaveBeenCalledWith(100);
    expect(actions.setSelection).toHaveBeenCalledWith({ kind: 'session', id: 100 });
  });

  it('preserves supporting terminals from other sessions when reseeding', async () => {
    const otherSessionTerminal = terminal({ id: 9, session_id: 200 });
    useDomainStore.setState({ supportingTerminals: [otherSessionTerminal] });

    const dbTerminals = [terminal({ id: 1 })];
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'resume_session') return { lost_conversation: false };
      if (cmd === 'list_supporting_terminals') return dbTerminals;
      throw new Error(`unexpected invoke: ${cmd}`);
    });

    const actions = {
      openTab: vi.fn(),
      setSelection: vi.fn(),
      upsertSession: vi.fn(),
      setSupportingTerminals: vi.fn(),
    };

    await resumeSessionAndSelect(session({ status: 'ended' }), actions);

    expect(actions.setSupportingTerminals).toHaveBeenCalledWith([
      otherSessionTerminal,
      ...dbTerminals,
    ]);
  });

  it('forwards a session-scoped auto-accept override and reflects it in the store', async () => {
    // The one-off "⚡" resume must reach the backend as an explicit override —
    // the whole point is that it does NOT touch the project's durable setting.
    // Mirroring it onto the session in the store is what makes the tab's ⚠
    // badge appear with the tab instead of a monitor tick later.
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'resume_session') return { lost_conversation: false };
      if (cmd === 'list_supporting_terminals') return [];
      throw new Error(`unexpected invoke: ${cmd}`);
    });

    const actions = {
      openTab: vi.fn(),
      setSelection: vi.fn(),
      upsertSession: vi.fn(),
      setSupportingTerminals: vi.fn(),
    };

    await resumeSessionAndSelect(session({ status: 'ended' }), actions, true);

    expect(mockedInvoke).toHaveBeenCalledWith('resume_session', {
      sessionId: 100,
      autoAcceptOverride: true,
    });
    expect(actions.upsertSession).toHaveBeenCalledWith(
      expect.objectContaining({ id: 100, status: 'active', auto_accept: true }),
    );
  });

  it('skips resume_session when the session is already live', async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_supporting_terminals') return [];
      throw new Error(`unexpected invoke: ${cmd}`);
    });

    const actions = {
      openTab: vi.fn(),
      setSelection: vi.fn(),
      upsertSession: vi.fn(),
      setSupportingTerminals: vi.fn(),
    };

    await resumeSessionAndSelect(session({ status: 'active' }), actions);

    expect(mockedInvoke).not.toHaveBeenCalledWith('resume_session', expect.anything());
    expect(actions.upsertSession).not.toHaveBeenCalled();
    expect(actions.openTab).toHaveBeenCalledWith(100);
    expect(actions.setSelection).toHaveBeenCalledWith({ kind: 'session', id: 100 });
  });

  it('does not touch the supporting-terminals store when the session has none', async () => {
    mockedInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_supporting_terminals') return [];
      throw new Error(`unexpected invoke: ${cmd}`);
    });

    const actions = {
      openTab: vi.fn(),
      setSelection: vi.fn(),
      upsertSession: vi.fn(),
      setSupportingTerminals: vi.fn(),
    };

    await resumeSessionAndSelect(session({ status: 'active' }), actions);

    expect(actions.setSupportingTerminals).not.toHaveBeenCalled();
  });
});
