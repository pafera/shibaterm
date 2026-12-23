import { describe, expect, it } from 'vitest';
import {
  detectAiToolBySession,
  duplicateProjectNames,
  archivedProjects,
  filterFavorites,
  filterProjectsByName,
  groupProjectsByWorkspace,
  filterSessions,
  groupTerminalsBySession,
  indexProjectsById,
  sortActiveSessions,
} from './sidebarData';
import type { Project, Session, SupportingTerminal } from '../types';

function project(id: number, name: string, path: string): Project {
  return {
    id,
    name,
    path,
    bg_color: null,
    terminal_theme: null,
    discovered: false,
    auto_accept: false,
    transcripts_enabled: null,
    notifications_mode: null,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    model: null,
    git_branch: null,
    git_head_start: null,
    created_at: null,
    updated_at: null,
    workspace: null,
    archived: false,
  } as Project;
}

function session(id: number, projectId: number, status: Session['status']): Session {
  return {
    id,
    project_id: projectId,
    status,
    tool: 'claude-code',
    started_at: '2026-01-01T00:00:00Z',
  } as Session;
}

function terminal(id: number, sessionId: number): SupportingTerminal {
  return {
    id,
    session_id: sessionId,
    pty_key: `pty-${id}`,
    label: `term-${id}`,
    created_at: '2026-01-01T00:00:00Z',
  };
}

const NONE: ReadonlySet<number> = new Set();

describe('sortActiveSessions', () => {
  it('keeps only active and waiting sessions', () => {
    const projects = [project(1, 'alpha', '/Users/me/work/alpha')];
    const sessions = [
      session(10, 1, 'active'),
      session(11, 1, 'ended'),
      session(12, 1, 'waiting'),
      session(13, 1, 'crashed'),
    ];
    const kept = sortActiveSessions(sessions, indexProjectsById(projects), NONE).map((s) => s.id);
    expect(kept).toEqual([10, 12]);
  });

  it('orders by project name', () => {
    const projects = [project(1, 'zulu', '/a/zulu'), project(2, 'alpha', '/a/alpha')];
    const sessions = [session(10, 1, 'active'), session(11, 2, 'active')];
    const order = sortActiveSessions(sessions, indexProjectsById(projects), NONE).map((s) => s.id);
    expect(order).toEqual([11, 10]);
  });

  it('breaks ties on the parent directory, so same-named projects are stable', () => {
    const projects = [
      project(1, 'app', '/Users/me/second/app'),
      project(2, 'app', '/Users/me/first/app'),
    ];
    const sessions = [session(10, 1, 'active'), session(11, 2, 'active')];
    const order = sortActiveSessions(sessions, indexProjectsById(projects), NONE).map((s) => s.id);
    expect(order).toEqual([11, 10]);
  });

  it('does not mutate the input array', () => {
    const projects = [project(1, 'a', '/a'), project(2, 'b', '/b')];
    const sessions = [session(11, 2, 'active'), session(10, 1, 'active')];
    const before = sessions.map((s) => s.id);
    sortActiveSessions(sessions, indexProjectsById(projects), NONE);
    expect(sessions.map((s) => s.id)).toEqual(before);
  });

  it('tolerates a session whose project is missing from the index', () => {
    const sessions = [session(10, 99, 'active')];
    expect(sortActiveSessions(sessions, new Map(), NONE).map((s) => s.id)).toEqual([10]);
  });

  // Startup ends every session the previous run left running before the
  // frontend connects, so the restored tabs are all `ended`. Dropping them here
  // is what left a dozen tabs on screen indexed by a one-row sidebar.
  it('admits a restored dormant session despite its ended status', () => {
    const projects = [project(1, 'alpha', '/a/alpha')];
    const sessions = [session(10, 1, 'ended'), session(11, 1, 'ended')];
    const kept = sortActiveSessions(sessions, indexProjectsById(projects), new Set([10])).map(
      (s) => s.id,
    );
    expect(kept).toEqual([10]);
  });

  it('sorts a dormant session in with the live ones rather than appending it', () => {
    const projects = [project(1, 'zulu', '/a/zulu'), project(2, 'alpha', '/a/alpha')];
    const sessions = [session(10, 1, 'active'), session(11, 2, 'ended')];
    const order = sortActiveSessions(sessions, indexProjectsById(projects), new Set([11])).map(
      (s) => s.id,
    );
    expect(order).toEqual([11, 10]);
  });

  // `String.prototype.localeCompare` builds a fresh Intl.Collator each
  // call, so an unmemoised comparator did 2·O(n log n) collator constructions
  // per sort. Comparator now precomputes keys and uses one cached collator —
  // spy on `Intl.Collator` construction and cap 1,000 sessions at a threshold.
  it('holds one collator across the whole 1,000-session sort', () => {
    const projects = Array.from({ length: 50 }, (_, i) => project(i + 1, `p${i}`, `/w/p${i}`));
    const sessions = Array.from({ length: 1_000 }, (_, i) =>
      session(1_000 + i, (i % 50) + 1, 'active'),
    );
    const OriginalCollator = Intl.Collator;
    let built = 0;
    // biome-ignore lint/suspicious/noExplicitAny: test-time spy on the built-in
    (Intl as any).Collator = function SpyCollator(...args: unknown[]) {
      built += 1;
      // biome-ignore lint/suspicious/noExplicitAny: forward the call
      return new (OriginalCollator as any)(...args);
    };
    (Intl as unknown as { Collator: typeof OriginalCollator }).Collator.prototype =
      OriginalCollator.prototype;
    try {
      const start = performance.now();
      sortActiveSessions(sessions, indexProjectsById(projects), NONE);
      const elapsed = performance.now() - start;
      // The module-level cache is the only construction that can happen inside
      // the call, and it happens at most once for the lifetime of the module.
      expect(built).toBeLessThanOrEqual(1);
      expect(elapsed).toBeLessThan(500);
    } finally {
      (Intl as unknown as { Collator: typeof OriginalCollator }).Collator = OriginalCollator;
    }
  });
});

describe('duplicateProjectNames', () => {
  it('returns only names occurring more than once', () => {
    const projects = [
      project(1, 'app', '/a/app'),
      project(2, 'app', '/b/app'),
      project(3, 'solo', '/c/solo'),
    ];
    expect(duplicateProjectNames(projects)).toEqual(new Set(['app']));
  });

  it('is empty when every name is unique', () => {
    expect(duplicateProjectNames([project(1, 'a', '/a'), project(2, 'b', '/b')]).size).toBe(0);
  });
});

describe('filterProjectsByName', () => {
  const projects = [project(1, 'ShibaTerm', '/a'), project(2, 'other', '/b')];

  it('returns the original array when the search is empty', () => {
    expect(filterProjectsByName(projects, '')).toBe(projects);
  });

  it('matches case-insensitively on a substring', () => {
    expect(filterProjectsByName(projects, 'shiba').map((p) => p.id)).toEqual([1]);
  });

  /// Name-only was the one field this codebase already knows collides —
  /// `duplicateProjectNames` renders a parent-directory subtitle precisely
  /// because two projects can be called `api`, and the filter could not search
  /// the thing that told them apart.
  it('matches the path, which is what disambiguates duplicate names', () => {
    const dupes = [project(1, 'api', '/work/alpha/api'), project(2, 'api', '/work/beta/api')];
    expect(filterProjectsByName(dupes, 'beta').map((p) => p.id)).toEqual([2]);
  });
});

describe('filterSessions', () => {
  const projects = [project(1, 'alpha', '/work/alpha'), project(2, 'beta', '/work/beta')];
  const byId = indexProjectsById(projects);
  const sessions = [session(10, 1, 'active'), session(20, 2, 'active')];

  it('returns the original array when the search is empty', () => {
    expect(filterSessions(sessions, byId, '')).toBe(sessions);
  });

  /// The filter narrowed the project list and left this one untouched, so
  /// filtering to one project still showed every running session in the app.
  it("narrows by the session's project", () => {
    expect(filterSessions(sessions, byId, 'beta').map((s) => s.id)).toEqual([20]);
  });

  it('matches a session title', () => {
    const titled = [{ ...sessions[0], title: 'fix the WAL pragma' }, sessions[1]];
    expect(filterSessions(titled, byId, 'wal').map((s) => s.id)).toEqual([10]);
  });

  it('matches the tool', () => {
    expect(filterSessions(sessions, byId, 'claude')).toHaveLength(2);
  });

  it('drops a session whose project is unknown', () => {
    expect(filterSessions([session(30, 999, 'active')], byId, 'alpha')).toEqual([]);
  });
});

describe('filterFavorites', () => {
  const projects = [project(1, 'alpha', '/work/alpha'), project(2, 'beta', '/work/beta')];
  const byId = indexProjectsById(projects);

  it('returns the original array when the search is empty', () => {
    const ids = [1, 2];
    expect(filterFavorites(ids, byId, '')).toBe(ids);
  });

  it('narrows to the matching project', () => {
    expect(filterFavorites([1, 2], byId, 'beta')).toEqual([2]);
  });

  it('drops a favourite whose project is gone', () => {
    expect(filterFavorites([999], byId, 'alpha')).toEqual([]);
  });
});

describe('groupTerminalsBySession', () => {
  it('groups by session id', () => {
    const grouped = groupTerminalsBySession([terminal(1, 100), terminal(2, 200)], []);
    expect(grouped.get(100)?.map((t) => t.id)).toEqual([1]);
    expect(grouped.get(200)?.map((t) => t.id)).toEqual([2]);
  });

  it('orders each group by tab-strip position', () => {
    // Tabs: session 100 first, then terminal 2, then terminal 1.
    const grouped = groupTerminalsBySession([terminal(1, 100), terminal(2, 100)], [100, -2, -1]);
    expect(grouped.get(100)?.map((t) => t.id)).toEqual([2, 1]);
  });

  it('sorts terminals with no open tab to the end, keeping their relative order', () => {
    const grouped = groupTerminalsBySession(
      [terminal(1, 100), terminal(2, 100), terminal(3, 100)],
      [-3],
    );
    expect(grouped.get(100)?.map((t) => t.id)).toEqual([3, 1, 2]);
  });
});

describe('detectAiToolBySession', () => {
  it('reports the first AI tool found among a session’s terminals', () => {
    const grouped = groupTerminalsBySession([terminal(1, 100), terminal(2, 100)], []);
    const detected = detectAiToolBySession(grouped, { 1: 'zsh', 2: 'claude --resume' });
    expect(detected.get(100)).toBe('claude-code');
  });

  it('omits sessions whose terminals run nothing interesting', () => {
    const grouped = groupTerminalsBySession([terminal(1, 100)], []);
    expect(detectAiToolBySession(grouped, { 1: 'zsh' }).has(100)).toBe(false);
  });

  it('omits sessions with no process information at all', () => {
    const grouped = groupTerminalsBySession([terminal(1, 100)], []);
    expect(detectAiToolBySession(grouped, {}).size).toBe(0);
  });
});

describe('groupProjectsByWorkspace', () => {
  const p = (id: number, workspace: string | null, archived = false): Project =>
    ({ ...project(id, `p${id}`, `/p${id}`), workspace, archived }) as Project;

  /// The feature has to be invisible until it is used: someone who has never
  /// tagged a project must see exactly the flat list they had before, or the
  /// heading is a cost everyone pays and few want.
  it('puts the ungrouped projects first and gives them no heading of their own', () => {
    const groups = groupProjectsByWorkspace([p(1, 'work'), p(2, null)]);
    expect(groups[0].workspace).toBeNull();
    expect(groups[0].projects.map((x) => x.id)).toEqual([2]);
  });

  it('sorts the named workspaces', () => {
    const groups = groupProjectsByWorkspace([p(1, 'zeta'), p(2, 'alpha')]);
    expect(groups.map((g) => g.workspace)).toEqual(['alpha', 'zeta']);
  });

  it('omits the ungrouped section entirely when every project is tagged', () => {
    const groups = groupProjectsByWorkspace([p(1, 'work')]);
    expect(groups.map((g) => g.workspace)).toEqual(['work']);
  });

  /// Archiving is not deleting: the row leaves the list and everything else
  /// stays, so it belongs in its own section rather than in a workspace.
  it('keeps archived projects out of every workspace', () => {
    const groups = groupProjectsByWorkspace([p(1, 'work', true), p(2, 'work')]);
    expect(groups[0].projects.map((x) => x.id)).toEqual([2]);
    expect(archivedProjects([p(1, 'work', true), p(2, 'work')]).map((x) => x.id)).toEqual([1]);
  });

  it('is empty for an empty list', () => {
    expect(groupProjectsByWorkspace([])).toEqual([]);
    expect(archivedProjects([])).toEqual([]);
  });
});
