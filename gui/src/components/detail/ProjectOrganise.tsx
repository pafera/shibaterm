import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../../stores/domain';
import { notifyError } from '../../lib/notifications';
import { onSubmitKey } from '../../lib/imeSubmit';
import type { Project } from '../../types';
import styles from '../DetailPanel.module.css';

/**
 * Where a project sits in the sidebar, and whether it is there at all.
 *
 * Archiving is not deleting: `delete_project` takes the sessions, transcripts
 * and spend with it (the one action wrapped in a ten-second undo), whereas
 * archiving only hides the row — digest, search and history still answer for it.
 *
 * Workspace is free text with a datalist of existing workspaces, not a fixed
 * list: a first one has to be typeable.
 */
export default function ProjectOrganise({ project }: { project: Project }) {
  const projects = useDomainStore((s) => s.projects);
  const [draft, setDraft] = useState(project.workspace ?? '');

  // Re-derived per render, not kept locally: another window may have moved a project.
  const workspaces = [...new Set(projects.map((p) => p.workspace).filter(Boolean))].sort();

  // Applied after the write lands, not before, or a failed write leaves the sidebar showing a workspace the DB lacks.
  const applyLocally = (patch: Partial<Project>) => {
    const { projects: current, setProjects } = useDomainStore.getState();
    setProjects(current.map((p) => (p.id === project.id ? { ...p, ...patch } : p)));
  };

  const commitWorkspace = () => {
    const trimmed = draft.trim();
    // Empty is `null`, not `""`, or an unnamed section appears in the sidebar.
    const next = trimmed === '' ? null : trimmed;
    if (next === (project.workspace ?? null)) return;
    // Literal command name: a variable name here escapes `ipc_surface_tests`'s argument-contract check.
    invoke('set_project_workspace', { projectId: project.id, workspace: next })
      .then(() => applyLocally({ workspace: next }))
      .catch((err) => notifyError('Could not move this project', err));
  };

  const toggleArchived = () => {
    const archived = !project.archived;
    invoke('set_project_archived', { projectId: project.id, archived })
      .then(() => applyLocally({ archived }))
      .catch((err) => notifyError('Could not archive this project', err));
  };

  return (
    <div className={styles.group}>
      <div className={styles.groupLabel}>Organise</div>
      <div className={styles.settingRow}>
        <span className={styles.rowLabel}>Workspace</span>
        <input
          value={draft}
          list="project-workspaces"
          placeholder="(none)"
          aria-label="Workspace"
          className={styles.textInput}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitWorkspace}
          onKeyDown={(e) => {
            onSubmitKey(e, commitWorkspace);
            // Escape abandons the edit, matching the rename fields elsewhere.
            if (e.key === 'Escape') setDraft(project.workspace ?? '');
          }}
        />
        <datalist id="project-workspaces">
          {workspaces.map((w) => (
            <option key={w as string} value={w as string} />
          ))}
        </datalist>
      </div>

      <div className={styles.settingRow}>
        <span className={styles.rowLabel}>
          {project.archived ? 'Archived — hidden from the sidebar' : 'Shown in the sidebar'}
        </span>
        <button type="button" className={styles.resetLink} onClick={toggleArchived}>
          {project.archived ? 'Unarchive' : 'Archive'}
        </button>
      </div>
      <div className={styles.hint}>
        Archiving keeps every session, transcript and dollar figure — it only moves the row out of
        the way. Deleting is below, and does not.
      </div>
    </div>
  );
}
