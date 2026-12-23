import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

// TabBarDnd (dnd-kit) is lazy-loaded now, so the tab strip appears one tick
// after render — every test below awaits its first tab before asserting.

// TabBar reaches Tauri through useCloseTab; mock the modules so the graph
// loads under jsdom, same as Overview.test.tsx.
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

import TabBar from './TabBar';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { Project, Session } from '../types';

const project = (id: number, name: string): Project =>
  ({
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
  }) as Project;

const session = (id: number, projectId: number, overrides: Partial<Session> = {}): Session =>
  ({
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
    ...overrides,
  }) as Session;

describe('TabBar session labels', () => {
  beforeEach(() => {
    useDomainStore.setState({
      projects: [project(1, 'shibaterm'), project(2, 'starling')],
      sessions: [session(10, 1), session(20, 2)],
      supportingTerminals: [],
      terminalActiveProcesses: {},
    });
    useUiStore.setState({ activeTabId: 10, pendingRestoreResume: [] });
  });

  // The whole point of the label. A user restoring a dozen Claude Code tabs
  // previously got a dozen tabs reading "Claude Code" and no way to tell them
  // apart — the project name is the only distinguishing field.
  it('names the project, so same-tool tabs are distinguishable', async () => {
    render(<TabBar tabs={[10, 20]} />);
    await screen.findAllByRole('tab');
    expect(screen.getByText('shibaterm — Claude Code')).toBeTruthy();
    expect(screen.getByText('starling — Claude Code')).toBeTruthy();
  });

  it('puts the project in the accessible name too, ahead of the status', async () => {
    render(<TabBar tabs={[10]} />);
    expect((await screen.findByRole('tab')).getAttribute('aria-label')).toBe(
      'shibaterm, claude-code session, active',
    );
  });

  it('announces a dormant tab as resumable rather than as a finished session', async () => {
    useDomainStore.setState({ sessions: [session(10, 1, { status: 'ended' })] });
    useUiStore.setState({ pendingRestoreResume: [10] });
    render(<TabBar tabs={[10]} />);
    expect((await screen.findByRole('tab')).getAttribute('aria-label')).toBe(
      'shibaterm, claude-code session, not running, activate to resume',
    );
  });

  // The projects list arrives on its own IPC round trip, so tabs render at
  // least one frame before it. Falling back to the tool name keeps that frame
  // looking like the old label instead of flashing a placeholder.
  it('falls back to the bare tool name when the project has not loaded', async () => {
    useDomainStore.setState({ projects: [] });
    render(<TabBar tabs={[10]} />);
    await screen.findByRole('tab');
    expect(screen.getByText('Claude Code')).toBeTruthy();
  });
});

// The prompt queue used to be visible only in the session detail panel, which
// is unmounted whenever tabs are on screen — so a stalled queue was invisible.
describe('TabBar queue badge', () => {
  beforeEach(() => {
    useDomainStore.setState({
      projects: [project(1, 'shibaterm')],
      sessions: [session(10, 1)],
      supportingTerminals: [],
      terminalActiveProcesses: {},
    });
    useUiStore.setState({
      activeTabId: 10,
      pendingRestoreResume: [],
      promptQueues: {},
      promptDeliveryFailures: {},
    });
  });

  it('shows how many prompts are waiting for the tab', async () => {
    useUiStore.setState({ promptQueues: { 10: ['one', 'two'] } });
    render(<TabBar tabs={[10]} />);
    await screen.findByRole('tab');
    expect(screen.getByLabelText('2 prompts queued').textContent).toBe('⏵2');
  });

  it('says nothing when nothing is queued', async () => {
    render(<TabBar tabs={[10]} />);
    await screen.findByRole('tab');
    expect(screen.queryByLabelText(/prompts queued/)).toBeNull();
  });

  // A queue that is merely busy and one that is stuck look identical without
  // this: the count is the same, the failure is not.
  it('marks a stalled queue when the last delivery failed', async () => {
    useUiStore.setState({
      promptQueues: { 10: ['one'] },
      promptDeliveryFailures: { 10: 2 },
    });
    render(<TabBar tabs={[10]} />);
    await screen.findByRole('tab');
    expect(screen.getByLabelText('1 prompts queued').getAttribute('data-failed')).toBe('true');
  });
});

// The strip runs two keyboard contracts over the same nodes. They are split by
// key so neither can swallow the other, and these tests are what holds the
// split in place — dnd-kit's defaults claim both keys, so a future upgrade or a
// dropped `keyboardCodes` would silently take tab activation away again.
describe('TabBar keyboard contracts', () => {
  beforeEach(() => {
    useDomainStore.setState({
      projects: [project(1, 'shibaterm'), project(2, 'starling')],
      sessions: [session(10, 1), session(20, 2)],
      supportingTerminals: [],
      terminalActiveProcesses: {},
    });
    useUiStore.setState({ activeTabId: 10, pendingRestoreResume: [] });
  });

  // What `role="tab"` promises. Cmd+1…9 is not a substitute: those chords stop
  // at the ninth tab, and they are not the key a screen-reader user is told to
  // press when the strip announces itself as a tab list.
  it('activates a focused tab on Enter, without also picking it up', async () => {
    render(<TabBar tabs={[10, 20]} />);
    const tab = (await screen.findAllByRole('tab'))[1];
    tab.focus();
    fireEvent.keyDown(tab, { key: 'Enter', code: 'Enter' });
    expect(useUiStore.getState().activeTabId).toBe(20);
    // dnd-kit's default start set claims Enter too; leaving it there would
    // switch to the tab and strand it mid-drag on the same keystroke.
    expect(tab).not.toHaveAttribute('data-dragging');
  });

  // Space stays the pick-up key, and it is the key dnd-kit announces — the two
  // are asserted together because a start set that drifts from the announced
  // instructions is a defect a sighted developer never sees.
  it('picks a tab up for a keyboard reorder on the key it announces', async () => {
    render(<TabBar tabs={[10, 20]} />);
    const tabs = await screen.findAllByRole('tab');
    expect(screen.getByText(/to pick up a draggable item, press the space bar/i)).toBeTruthy();

    const tab = tabs[1];
    tab.focus();
    fireEvent.keyDown(tab, { key: ' ', code: 'Space' });
    expect(tab).toHaveAttribute('data-dragging', 'true');
    expect(useUiStore.getState().activeTabId).toBe(10);
  });

  // Once a drag is in flight Enter means "drop it here" — switching tabs out
  // from under the drag would strand the user mid-reorder.
  it('yields Enter to the drag once one is in flight', async () => {
    render(<TabBar tabs={[10, 20]} />);
    const tab = (await screen.findAllByRole('tab'))[1];
    tab.focus();
    fireEvent.keyDown(tab, { key: ' ', code: 'Space' });
    fireEvent.keyDown(tab, { key: 'Enter', code: 'Enter' });
    expect(useUiStore.getState().activeTabId).toBe(10);
  });
});
