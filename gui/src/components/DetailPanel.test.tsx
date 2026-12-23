import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Project, Session } from '../types';

// The three detail views own their own data fetching and are not what this
// routing test is about — stub them to a sentinel each so the assertions read
// as "which view did the selection land on".
vi.mock('./detail/DetailEmptyState', () => ({
  default: () => <div>empty-state</div>,
}));
vi.mock('./detail/ProjectDetail', () => ({
  default: () => <div>project-detail</div>,
}));
vi.mock('./detail/SessionDetail', () => ({
  default: () => <div>session-detail</div>,
}));
vi.mock('./detail/TerminalDetail', () => ({
  default: ({ session, project }: { session?: unknown; project?: unknown }) => (
    <div>
      terminal-detail
      {session ? ' with-session' : ' no-session'}
      {project ? ' with-project' : ' no-project'}
    </div>
  ),
}));

import DetailPanel from './DetailPanel';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { SupportingTerminal } from '../types';

const project = { id: 10, name: 'x', path: '/repos/x' } as Project;
const session = { id: 1, project_id: 10 } as Session;
const terminal = { id: 5, session_id: 1, pty_key: 'pty-5', label: 'zsh' } as SupportingTerminal;

describe('DetailPanel', () => {
  beforeEach(() => {
    useDomainStore.setState({ projects: [project], sessions: [session] });
    useUiStore.setState({ selection: { kind: 'none' } });
  });

  // The three views are behind `lazy()`, so their content lands after a
  // microtask — `findBy*` awaits that instead of asserting synchronously.
  it('routes each resolvable selection to its own view', async () => {
    useUiStore.setState({ selection: { kind: 'project', id: 10 } });
    const { rerender } = render(<DetailPanel />);
    expect(await screen.findByText('project-detail')).toBeInTheDocument();

    useUiStore.setState({ selection: { kind: 'session', id: 1 } });
    rerender(<DetailPanel />);
    expect(await screen.findByText('session-detail')).toBeInTheDocument();
  });

  it.each([
    ['project', { kind: 'project', id: 404 } as const],
    ['session', { kind: 'session', id: 404 } as const],
    ['terminal', { kind: 'terminal', id: 404 } as const],
  ])('falls back to the empty state for a %s the store has lost', async (_label, selection) => {
    // This component *is* the content area whenever no tab is open, so
    // rendering nothing leaves a blank window with no way out. A selection can
    // outlive its target — a deleted project, a session dropped by a refresh.
    useUiStore.setState({ selection });
    render(<DetailPanel />);
    expect(await screen.findByText('empty-state')).toBeInTheDocument();
  });

  it('routes a supporting-terminal selection to TerminalDetail, resolved up to its owning session and project', async () => {
    useDomainStore.setState({
      projects: [project],
      sessions: [session],
      supportingTerminals: [terminal],
    });
    useUiStore.setState({ selection: { kind: 'terminal', id: 5 } });

    render(<DetailPanel />);

    expect(
      await screen.findByText(/terminal-detail with-session with-project/),
    ).toBeInTheDocument();
  });

  it('still shows TerminalDetail for an orphaned terminal whose owning session is gone', async () => {
    // The terminal itself is a supporting record, not a tab kept alive by its
    // session — a session dropped by a refresh must not blank the panel.
    useDomainStore.setState({ projects: [project], sessions: [], supportingTerminals: [terminal] });
    useUiStore.setState({ selection: { kind: 'terminal', id: 5 } });

    render(<DetailPanel />);

    expect(await screen.findByText(/terminal-detail no-session no-project/)).toBeInTheDocument();
  });
});
