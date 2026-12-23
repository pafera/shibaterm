import { useMemo, useState } from 'react';
import { Project } from '../../types';
import { archivedProjects, groupProjectsByWorkspace } from '../../lib/sidebarData';
import { parentDirLabel } from '../../lib/paths';
import styles from '../Sidebar.module.css';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import { contrastRatio } from '../../lib/contrast';

interface ProjectListProps {
  projects: Project[];
  duplicateNames: Set<string>;
  favoriteProjectIds: number[];
  selectedProjectId: number | null;
  onSelect: (projectId: number) => void;
  onAddFavorite: (projectId: number) => void;
  onNewSession: () => void;
}

// Not persisted: workspaces change as projects are tagged, and a restored
// collapse state would hide a section created since. Component state, not the store — nothing else reads it.
function useCollapsedSections() {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  return { collapsed, toggle };
}

export default function ProjectList({
  projects,
  duplicateNames,
  favoriteProjectIds,
  selectedProjectId,
  onSelect,
  onAddFavorite,
  onNewSession,
}: ProjectListProps) {
  const groups = useMemo(() => groupProjectsByWorkspace(projects), [projects]);
  const archived = useMemo(() => archivedProjects(projects), [projects]);
  const { collapsed, toggle } = useCollapsedSections();
  // One roving index across every visible row, not per section, or arrows would strand at a section boundary.
  const visible = useMemo(
    () =>
      groups.flatMap((g) => (g.workspace !== null && collapsed.has(g.workspace) ? [] : g.projects)),
    [groups, collapsed],
  );
  const roved = useRovingTabIndex(visible.length);
  return (
    <section className={styles.sectionLast} aria-label="Projects">
      <div className={styles.sectionLabel}>Projects</div>
      <button
        type="button"
        className={styles.newRow}
        onClick={onNewSession}
        aria-label="Create new session"
      >
        + New...
      </button>
      {/* One tab stop for the whole list, arrows within it — not one stop per row. */}
      <div role="list" aria-label="Projects">
        {groups.map((group) => {
          const isCollapsed = group.workspace !== null && collapsed.has(group.workspace);
          return (
            <div key={group.workspace ?? '(ungrouped)'}>
              {/* Ungrouped section has no heading, so an untagged user sees the same flat list as before. */}
              {group.workspace !== null && (
                <button
                  type="button"
                  className={styles.workspaceHeader}
                  aria-expanded={!isCollapsed}
                  onClick={() => toggle(group.workspace as string)}
                >
                  <span aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span> {group.workspace}
                  <span className={styles.workspaceCount}>{group.projects.length}</span>
                </button>
              )}
              {!isCollapsed &&
                group.projects.map((project) => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    selected={selectedProjectId === project.id}
                    favorited={favoriteProjectIds.includes(project.id)}
                    showParent={duplicateNames.has(project.name)}
                    roving={roved.itemProps(visible.indexOf(project))}
                    onSelect={onSelect}
                    onAddFavorite={onAddFavorite}
                  />
                ))}
            </div>
          );
        })}
      </div>

      {/* Archiving is not deleting: `delete_project` takes sessions, transcripts and spend with it; this doesn't. */}
      {archived.length > 0 && (
        <>
          <button
            type="button"
            className={styles.workspaceHeader}
            aria-expanded={!collapsed.has(ARCHIVED_KEY)}
            onClick={() => toggle(ARCHIVED_KEY)}
          >
            <span aria-hidden="true">{collapsed.has(ARCHIVED_KEY) ? '▸' : '▾'}</span> Archived
            <span className={styles.workspaceCount}>{archived.length}</span>
          </button>
          {!collapsed.has(ARCHIVED_KEY) && (
            <div role="list" aria-label="Archived projects">
              {archived.map((project) => (
                <ProjectRow
                  key={project.id}
                  project={project}
                  selected={selectedProjectId === project.id}
                  favorited={favoriteProjectIds.includes(project.id)}
                  showParent={duplicateNames.has(project.name)}
                  // Not in the roving index — a shared index would walk arrows out of the active projects.
                  roving={{ tabIndex: 0 }}
                  onSelect={onSelect}
                  onAddFavorite={onAddFavorite}
                />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** The collapse key for the archived section; workspaces use their own names. */
const ARCHIVED_KEY = '\u0000archived';

/** One project row. Extracted when the list gained sections and a second list. */
function ProjectRow({
  project,
  selected,
  favorited,
  showParent,
  roving,
  onSelect,
  onAddFavorite,
}: {
  project: Project;
  selected: boolean;
  favorited: boolean;
  showParent: boolean;
  roving: Record<string, unknown>;
  onSelect: (projectId: number) => void;
  onAddFavorite: (projectId: number) => void;
}) {
  return (
    <div role="listitem">
      <div
        className={styles.projectRow}
        data-selected={selected || undefined}
        // Gradient layers the selection tint over the user's colour so a selected coloured project reads as both.
        style={projectBackground(project.bg_color, selected)}
      >
        <button
          type="button"
          className={styles.projectBody}
          onClick={() => onSelect(project.id)}
          aria-label={`Select project: ${project.name}`}
          aria-current={selected ? 'true' : undefined}
          {...roving}
        >
          <span className={styles.rowText}>
            <span
              className={styles.projectName}
              style={{ color: projectForeground(project.bg_color) }}
            >
              {project.name}
            </span>
            {showParent && (
              <span
                className={styles.rowSubtitle}
                style={{ color: projectForeground(project.bg_color) }}
              >
                {parentDirLabel(project.path)}
              </span>
            )}
          </span>
        </button>
        {/* Always in the DOM for keyboard reach. Favourited shows dimmed, non-interactive "★" — removed from Favourites above instead. */}
        <button
          type="button"
          className={styles.favoriteToggle}
          data-favorited={favorited || undefined}
          disabled={favorited}
          onClick={() => onAddFavorite(project.id)}
          aria-label={favorited ? `Favorite: ${project.name}` : `Add favorite: ${project.name}`}
          aria-pressed={favorited}
          // Out of tab order: the row is the stop; the star is reached by Tabbing forward from it.
          tabIndex={-1}
        >
          {favorited ? '★' : '☆'}
        </button>
      </div>
    </div>
  );
}

/** The two text colours a tinted project row picks between. */
const DARK_FG = '#0b1220';
const LIGHT_FG = '#e2e8f0';

/**
 * Whichever of the two text colours reads better on the user's row colour, or
 * `undefined` when the row has none and the stylesheet's own colour applies.
 * The custom picker accepts any hex, so the row's background cannot assume
 * the light foreground is legible on it.
 */
// eslint-disable-next-line react-refresh/only-export-components -- read by the contrast test, not a component
export function projectForeground(bgColor: string | null): string | undefined {
  if (!bgColor) return undefined;
  return (contrastRatio(DARK_FG, bgColor) ?? 0) > (contrastRatio(LIGHT_FG, bgColor) ?? 0)
    ? DARK_FG
    : LIGHT_FG;
}

/** Row background: user colour, selection tint, or both. `undefined` lets the stylesheet's own rules apply. */
function projectBackground(bgColor: string | null, selected: boolean) {
  if (!bgColor) return undefined;
  if (!selected) return { background: bgColor };
  const tint = 'var(--ui-selection-bg)';
  return { background: `linear-gradient(${tint}, ${tint}), ${bgColor}` };
}
