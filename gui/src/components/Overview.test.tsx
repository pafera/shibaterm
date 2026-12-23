import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// Overview transitively imports useTauriEvents (for the registries), which pulls
// in the Tauri core/event modules at import time. Mock them so the module graph
// loads under jsdom.
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

import Overview from './Overview';
import { terminalFocusRegistry, terminalSnapshotRegistry } from '../hooks/useTauriEvents';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { Project, Session, SupportingTerminal } from '../types';

const project = (id: number, name: string): Project => ({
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

const session = (id: number, projectId: number): Session => ({
  id,
  project_id: projectId,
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
});

const terminal = (id: number, sessionId: number, label: string): SupportingTerminal => ({
  id,
  session_id: sessionId,
  pty_key: `pty-${id}`,
  label,
  created_at: '2026-01-01T00:00:00Z',
});

// Stand-in for a mounted terminal. A real TerminalTab registers a
// `terminal.focus()` closure, so a focusable node outside the overlay is the
// whole of what these tests need to observe where the keyboard ends up.
const panes: HTMLElement[] = [];
const mountPane = (tabId: number): HTMLElement => {
  const pane = document.createElement('textarea');
  document.body.appendChild(pane);
  panes.push(pane);
  terminalFocusRegistry.set(tabId, () => pane.focus());
  return pane;
};

describe('Overview', () => {
  afterEach(() => {
    for (const pane of panes) pane.remove();
    panes.length = 0;
    terminalFocusRegistry.clear();
  });

  beforeEach(() => {
    useDomainStore.setState({
      projects: [project(1, 'Alpha'), project(2, 'Bravo')],
      sessions: [session(10, 1), session(20, 2)],
      supportingTerminals: [terminal(5, 10, 'vim main.rs')],
      // session 10 + terminal 5 (as -5) + session 20 are open, across two projects
      activeTabs: [10, -5, 20],
      progressBySession: {},
    });
    useUiStore.setState({
      activeTabId: 10,
      selection: { kind: 'session', id: 10 },
      overviewActive: true,
    });
  });

  it('renders one block per open tab, across all projects', () => {
    render(<Overview />);
    expect(
      screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Switch to Alpha — vim main.rs, Active' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Switch to Bravo — Claude Code, Active' }),
    ).toBeInTheDocument();
  });

  it('marks the currently-active tab as aria-current', () => {
    render(<Overview />);
    const active = screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' });
    expect(active).toHaveAttribute('aria-current', 'true');
  });

  it('clicking a block switches to that tab and closes the overlay', () => {
    render(<Overview />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Bravo — Claude Code, Active' }));
    const ui = useUiStore.getState();
    expect(ui.activeTabId).toBe(20);
    expect(ui.selection).toEqual({ kind: 'session', id: 20 });
    expect(ui.overviewActive).toBe(false);
  });

  it('clicking a terminal block pins selection to the parent session', () => {
    render(<Overview />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Alpha — vim main.rs, Active' }));
    const ui = useUiStore.getState();
    expect(ui.activeTabId).toBe(-5);
    expect(ui.selection).toEqual({ kind: 'session', id: 10 });
  });

  it('Escape closes the overlay without switching tabs', () => {
    render(<Overview />);
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Tab overview' }), { key: 'Escape' });
    const ui = useUiStore.getState();
    expect(ui.overviewActive).toBe(false);
    // No tab switch happened — still on the tab we opened the overview from.
    expect(ui.activeTabId).toBe(10);
  });

  // A terminal refocuses itself when its tab *becomes* active, so re-selecting
  // the tab you are already on gives that effect nothing to react to: without
  // an explicit handoff the overlay tears down onto <body> and the user's next
  // keystroke is swallowed.
  it('hands the keyboard back to the terminal when the active tab is re-selected', () => {
    const pane = mountPane(10);
    render(<Overview />);
    expect(document.activeElement).not.toBe(pane);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' }));
    expect(document.activeElement).toBe(pane);
  });

  // The other direction is the tab's own business: the pane being switched to
  // may not be mounted yet, and only its mount effect knows when it is.
  it('leaves a tab being switched to to focus itself', () => {
    const pane = mountPane(20);
    render(<Overview />);

    fireEvent.click(screen.getByRole('button', { name: 'Switch to Bravo — Claude Code, Active' }));
    expect(document.activeElement).not.toBe(pane);
  });

  // The status dot is aria-hidden decoration, so the accessible name is the
  // only place this distinction exists for a screen-reader user.
  it('says the status in the accessible name, not only in the dot', () => {
    useDomainStore.setState({
      sessions: [session(10, 1), { ...session(20, 2), status: 'ended' }],
    });
    render(<Overview />);
    expect(
      screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Switch to Bravo — Claude Code, Ended' }),
    ).toBeInTheDocument();
  });

  // A tab can render a frame ahead of its session landing in the store. Saying
  // nothing is honest there; appending a guess, or a bare comma, is not.
  it('omits the status when the tab has no resolved record yet', () => {
    useDomainStore.setState({ activeTabs: [999] });
    render(<Overview />);
    expect(screen.getByRole('button', { name: 'Switch to Unknown — Session' })).toBeInTheDocument();
  });

  it('shows an empty state when no tabs are open', () => {
    useDomainStore.setState({ activeTabs: [] });
    render(<Overview />);
    expect(screen.getByText('No open tabs')).toBeInTheDocument();
  });

  it('draws the live thumbnail when the registry has a snapshot for the tab', () => {
    terminalSnapshotRegistry.set(10, () => ['$ npm test', 'PASS  3 suites']);
    render(<Overview />);
    const card = screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' });
    expect(card.textContent).toContain('$ npm test');
    terminalSnapshotRegistry.delete(10);
  });

  it('shows live progress text in the placeholder for a running session with no snapshot yet', () => {
    useDomainStore.setState({ progressBySession: { 10: '42 tool calls' } });
    render(<Overview />);
    const card = screen.getByRole('button', { name: 'Switch to Alpha — Claude Code, Active' });
    expect(card.textContent).toContain('42 tool calls');
  });

  it('closing on Escape with no prior active tab does not try to refocus anything', () => {
    useUiStore.setState({ activeTabId: null });
    render(<Overview />);
    expect(() =>
      fireEvent.keyDown(screen.getByRole('dialog', { name: 'Tab overview' }), { key: 'Escape' }),
    ).not.toThrow();
    expect(useUiStore.getState().overviewActive).toBe(false);
  });

  it('clicking a terminal tab whose record the store has dropped still switches tabs', () => {
    // `sessionIdForTab` resolves a supporting terminal up to its owning
    // session to pin the sidebar selection; a terminal removed from the store
    // (closed elsewhere) must not leave the click unhandled.
    useDomainStore.setState({ activeTabs: [10, -99] });
    render(<Overview />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Unknown — terminal 99' }));
    expect(useUiStore.getState().activeTabId).toBe(-99);
  });
});
