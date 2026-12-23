import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Profiler } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Session } from '../types';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));

import { invoke } from '@tauri-apps/api/core';

import StatusBar from './StatusBar';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { SHORTCUT_ACTIONS, formatChord } from '../lib/keybindings';

const session = (id: number, status: Session['status']): Session => ({
  id,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status,
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: 0,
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

/** Render under a Profiler and hand back the live commit count. */
const renderCounted = () => {
  const counter = { renders: 0 };
  render(
    <Profiler
      id="status-bar"
      onRender={() => {
        counter.renders += 1;
      }}
    >
      <StatusBar onOpenSettings={() => {}} onRunAction={() => {}} />
    </Profiler>,
  );
  return counter;
};

describe('StatusBar live counts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useDomainStore.setState({
      sessions: [],
      projects: [],
      supportingTerminals: [],
      activeTabs: [],
      progressBySession: {},
    });
    useUiStore.setState({
      activeTabId: null,
      selection: { kind: 'none' },
      pendingRestoreResume: [],
      broadcastInput: false,
    });
  });

  it('counts active and waiting sessions and omits a count of zero', () => {
    useDomainStore.setState({
      sessions: [
        session(1, 'active'),
        session(2, 'waiting'),
        session(3, 'active'),
        session(4, 'ended'),
      ],
    });

    renderCounted();

    expect(screen.getByText(/2 active/)).toBeInTheDocument();
    expect(screen.getByText(/1 waiting/)).toBeInTheDocument();

    // A zero count renders nothing at all, rather than "0 waiting".
    act(() => useDomainStore.setState({ sessions: [session(1, 'active')] }));
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
  });

  it('ignores a store write that leaves both counts alone', () => {
    // Both counts come from one selector, and that selector builds a fresh
    // object per call — so the re-render gate lives entirely in the shallow
    // comparison of the two numbers. Without it the bar would re-render for
    // every progress tick it renders nothing from.
    useDomainStore.setState({ sessions: [session(1, 'active')] });
    const counter = renderCounted();
    counter.renders = 0;

    act(() => useDomainStore.getState().updateSessionProgress(1, '· Determining… (16s)'));

    expect(counter.renders).toBe(0);
  });

  it('re-renders when a session changes the counts', () => {
    useDomainStore.setState({ sessions: [session(1, 'active')] });
    renderCounted();

    act(() => useDomainStore.getState().updateSessionStatus(1, 'waiting'));

    expect(screen.getByText(/1 waiting/)).toBeInTheDocument();
    expect(screen.queryByText(/active/)).not.toBeInTheDocument();
  });
});

describe('StatusBar Actions menu', () => {
  const noop = () => {};

  beforeEach(() => {
    window.localStorage.clear();
    useDomainStore.setState({
      sessions: [],
      supportingTerminals: [],
      activeTabs: [],
      shortcuts: {},
      favoriteActionIds: [],
    });
    useUiStore.setState({
      activeTabId: null,
      selection: { kind: 'none' },
      broadcastInput: false,
      recentActionIds: [],
    });
  });

  const open = (props: Partial<Parameters<typeof StatusBar>[0]> = {}) => {
    render(<StatusBar onOpenSettings={noop} onRunAction={noop} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    return screen.getByRole('region', { name: 'Actions' });
  };

  it('lists every rebindable action with the chord in force', () => {
    useDomainStore.setState({ shortcuts: { close_tab: 'CmdOrCtrl+Shift+KeyX' } });

    const panel = open();

    for (const action of SHORTCUT_ACTIONS) {
      expect(within(panel).getByText(action.label)).toBeInTheDocument();
    }
    // The override, not the shipped default.
    expect(within(panel).getByText(formatChord('CmdOrCtrl+Shift+KeyX'))).toBeInTheDocument();
  });

  it('sorts All actions by label', () => {
    open();

    const all = screen.getByRole('region', { name: 'All actions' });
    const labels = Array.from(all.querySelectorAll('[role="listitem"] button:first-child')).map(
      (button) => button.querySelector('span')?.textContent ?? '',
    );
    expect(labels).toEqual(
      [...SHORTCUT_ACTIONS].map((a) => a.label).sort((a, b) => a.localeCompare(b)),
    );
  });

  it('runs an action and records it under Recently used, newest first', () => {
    const onRunAction = vi.fn();
    const panel = open({ onRunAction });

    fireEvent.click(within(panel).getByTitle(SHORTCUT_ACTIONS[1].description));

    expect(onRunAction).toHaveBeenCalledWith(SHORTCUT_ACTIONS[1].id);
    // Closed before dispatch: several actions open a modal.
    expect(screen.queryByRole('region', { name: 'Actions' })).not.toBeInTheDocument();

    // The store records use; the prop is a spy here, so drive it directly.
    act(() => {
      useUiStore.getState().noteActionUsed(SHORTCUT_ACTIONS[1].id);
      useUiStore.getState().noteActionUsed(SHORTCUT_ACTIONS[0].id);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
    const recent = screen.getByRole('region', { name: 'Recently used' });
    const labels = Array.from(recent.querySelectorAll('[role="listitem"]')).map(
      (row) => row.textContent ?? '',
    );
    expect(labels).toHaveLength(2);
    expect(labels[0]).toContain(SHORTCUT_ACTIONS[0].label);
    expect(labels[1]).toContain(SHORTCUT_ACTIONS[1].label);
  });

  it('pins an action to Favorites and persists the list', () => {
    const panel = open();

    fireEvent.click(
      within(panel).getByRole('button', { name: `Add favorite: ${SHORTCUT_ACTIONS[2].label}` }),
    );

    expect(useDomainStore.getState().favoriteActionIds).toEqual([SHORTCUT_ACTIONS[2].id]);
    expect(invoke).toHaveBeenCalledWith('save_actions', {
      actions: { favorites: [SHORTCUT_ACTIONS[2].id] },
    });

    const favorites = screen.getByRole('region', { name: 'Favorites' });
    expect(within(favorites).getByText(SHORTCUT_ACTIONS[2].label)).toBeInTheDocument();

    // The star in Favorites and the one in All actions report one state.
    for (const button of screen.getAllByRole('button', {
      name: `Remove favorite: ${SHORTCUT_ACTIONS[2].label}`,
    })) {
      expect(button).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('unpins, leaving the Favorites column in place with its empty state', () => {
    useDomainStore.setState({ favoriteActionIds: [SHORTCUT_ACTIONS[2].id] });
    const panel = open();

    fireEvent.click(
      within(panel).getAllByRole('button', {
        name: `Remove favorite: ${SHORTCUT_ACTIONS[2].label}`,
      })[0],
    );

    expect(useDomainStore.getState().favoriteActionIds).toEqual([]);
    // The column stays: it sits beside the others, so collapsing it would
    // resize them under the cursor on the click that emptied it.
    const favorites = screen.getByRole('region', { name: 'Favorites' });
    expect(within(favorites).getByText('Star an action to pin it here.')).toBeInTheDocument();
  });

  it('opens the shortcuts settings section from Customize', () => {
    const onOpenSettings = vi.fn();
    open({ onOpenSettings });

    fireEvent.click(screen.getByRole('button', { name: 'Customize' }));

    expect(onOpenSettings).toHaveBeenCalledWith('shortcuts');
    expect(screen.queryByRole('region', { name: 'Actions' })).not.toBeInTheDocument();
  });
});
