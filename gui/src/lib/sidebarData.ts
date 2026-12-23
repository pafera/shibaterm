import type { Project, Session, SupportingTerminal, TabId, Tool } from '../types';
import { parentDirLabel } from './paths';
import { aiToolFromCommand } from './tool';

/**
 * The Sidebar's derived data, as pure functions.
 *
 * Split out of memo bodies in the component so the sort/disambiguation/
 * ordering rules — product decisions in their own right — are testable
 * independent of rendering.
 */

/**
 * The sessions the sidebar lists — every live one, plus every dormant tab
 * startup restore brought back — ordered by project name, then by the parent
 * directory of the project path.
 *
 * `dormantSessionIds` (= `pendingRestoreResume`) keeps the list matching
 * what's actually on screen: startup ends every session the previous run left
 * running before the frontend connects, so a live-status-only filter would
 * hide a strip of restored tabs. A dormant session's status stays `ended`, so
 * it still shows the neutral ○ and "not running".
 *
 * The secondary sort key exists because two checkouts of the same repo
 * produce two projects with identical names, and without it their sessions
 * interleave in an order that changes between renders.
 */
/**
 * `localeCompare` builds a fresh `Intl.Collator` on every call, so an unmemoised
 * comparator hits it 2·O(n log n) times per sort — at 1,000 sessions, ~20k
 * collator constructions plus 2 `parentDirLabel` calls per compare. Precompute
 * both keys per row and cache one collator so the comparator does two string
 * comparisons and nothing else.
 */
const SIDEBAR_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'variant' });

export function sortActiveSessions(
  sessions: Session[],
  projectById: Map<number, Project>,
  dormantSessionIds: ReadonlySet<number>,
) {
  const filtered = sessions.filter(
    (s) => s.status === 'active' || s.status === 'waiting' || dormantSessionIds.has(s.id),
  );
  const decorated = filtered.map((session) => {
    const project = projectById.get(session.project_id);
    return {
      session,
      name: project?.name ?? '',
      parent: parentDirLabel(project?.path ?? ''),
    };
  });
  decorated.sort((a, b) => {
    const cmp = SIDEBAR_COLLATOR.compare(a.name, b.name);
    if (cmp !== 0) return cmp;
    return SIDEBAR_COLLATOR.compare(a.parent, b.parent);
  });
  return decorated.map((d) => d.session);
}

export function indexProjectsById(projects: Project[]): Map<number, Project> {
  return new Map(projects.map((p) => [p.id, p]));
}

/**
 * Project names that occur more than once, and therefore need the parent
 * directory shown alongside them.
 *
 * Computed from all projects, not the filtered set, so a row's label doesn't
 * change shape as the user types in the filter box.
 */
export function duplicateProjectNames(projects: Project[]): Set<string> {
  const counts = new Map<string, number>();
  for (const p of projects) counts.set(p.name, (counts.get(p.name) ?? 0) + 1);
  const dupes = new Set<string>();
  for (const [name, n] of counts) if (n > 1) dupes.add(name);
  return dupes;
}

/**
 * Projects matching the sidebar filter.
 *
 * Matches the **path** as well as the name — `duplicateProjectNames` shows a
 * parent-directory subtitle precisely because names can collide, and the
 * filter needs to search that too.
 */
export function filterProjectsByName(projects: Project[], search: string): Project[] {
  if (!search) return projects;
  const needle = search.toLowerCase();
  return projects.filter(
    (p) => p.name.toLowerCase().includes(needle) || p.path.toLowerCase().includes(needle),
  );
}

/**
 * Active sessions matching the sidebar filter.
 *
 * Matches a session's own title, its tool, and its project's name or path —
 * the row shows all of those, and hiding a row the user can read the needle
 * in would be worse than no filter.
 */
export function filterSessions(
  sessions: Session[],
  projectById: Map<number, Project>,
  search: string,
): Session[] {
  if (!search) return sessions;
  const needle = search.toLowerCase();
  return sessions.filter((s) => {
    if (s.title?.toLowerCase().includes(needle)) return true;
    if (s.tool.toLowerCase().includes(needle)) return true;
    const project = projectById.get(s.project_id);
    return Boolean(
      project &&
      (project.name.toLowerCase().includes(needle) || project.path.toLowerCase().includes(needle)),
    );
  });
}

/** Favourite ids whose project matches the filter. Same rule as the lists above. */
export function filterFavorites(
  favoriteProjectIds: number[],
  projectById: Map<number, Project>,
  search: string,
): number[] {
  if (!search) return favoriteProjectIds;
  const needle = search.toLowerCase();
  return favoriteProjectIds.filter((id) => {
    const project = projectById.get(id);
    return Boolean(
      project &&
      (project.name.toLowerCase().includes(needle) || project.path.toLowerCase().includes(needle)),
    );
  });
}

/**
 * Terminals grouped by session, each group ordered to match the tab strip.
 *
 * A terminal's position comes from its `-id` slot in `activeTabs`; terminals
 * with no open tab sort to the end of their group, keeping their existing
 * relative order (the sort is stable).
 */
export function groupTerminalsBySession(
  supportingTerminals: SupportingTerminal[],
  activeTabs: TabId[],
): Map<number, SupportingTerminal[]> {
  const tabPosition = new Map<number, number>();
  activeTabs.forEach((tab, i) => {
    if (tab < 0) tabPosition.set(-tab, i);
  });

  const bySession = new Map<number, SupportingTerminal[]>();
  for (const t of supportingTerminals) {
    const list = bySession.get(t.session_id);
    if (list) list.push(t);
    else bySession.set(t.session_id, [t]);
  }
  for (const list of bySession.values()) {
    list.sort(
      (a, b) =>
        (tabPosition.get(a.id) ?? Number.POSITIVE_INFINITY) -
        (tabPosition.get(b.id) ?? Number.POSITIVE_INFINITY),
    );
  }
  return bySession;
}

/**
 * Sessions whose terminal tabs are currently running an AI CLI, keyed to the
 * first such tool found.
 *
 * Drives the "effective tool" relabel: a shell session whose terminal runs
 * `claude` reads as Claude Code until that process exits. Runtime only —
 * never written to the DB.
 */
export function detectAiToolBySession(
  terminalsBySession: Map<number, SupportingTerminal[]>,
  terminalActiveProcesses: Record<number, string | null>,
): Map<number, Tool> {
  const bySession = new Map<number, Tool>();
  for (const [sessionId, terminals] of terminalsBySession) {
    for (const t of terminals) {
      const tool = aiToolFromCommand(terminalActiveProcesses[t.id]);
      if (tool) {
        bySession.set(sessionId, tool);
        break;
      }
    }
  }
  return bySession;
}

/** A workspace heading and the projects under it. */
export interface ProjectGroup {
  /** `null` = the ungrouped projects, which render without a heading. */
  workspace: string | null;
  projects: Project[];
}

/**
 * Projects split by workspace, ungrouped first and then alphabetically.
 *
 * Ungrouped leads and renders with no heading, so someone who has never
 * touched a workspace sees exactly the list they had before.
 *
 * Archived projects are excluded entirely; `archivedProjects` is the other half.
 */
export function groupProjectsByWorkspace(projects: Project[]): ProjectGroup[] {
  const groups = new Map<string | null, Project[]>();
  for (const project of projects) {
    if (project.archived) continue;
    const key = project.workspace ?? null;
    const existing = groups.get(key);
    if (existing) existing.push(project);
    else groups.set(key, [project]);
  }
  const ungrouped = groups.get(null);
  groups.delete(null);
  const named = [...groups.entries()]
    .sort(([a], [b]) => (a as string).localeCompare(b as string))
    .map(([workspace, list]) => ({ workspace, projects: list }));
  return ungrouped ? [{ workspace: null, projects: ungrouped }, ...named] : named;
}

/** The archived projects, in the order they arrived. */
export function archivedProjects(projects: Project[]): Project[] {
  return projects.filter((p) => p.archived);
}
