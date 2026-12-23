import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { NotificationMode, NotificationsConfig, Project, Session } from '../../types';
import { resumeSessionAndSelect } from '../../lib/sessions';
import { notifyError } from '../../lib/notifications';
import { closeNeedsConfirmation, confirmCloseSession } from '../../lib/confirmCloseSession';
import { busyTerminalJobs, jobsLabel } from '../../lib/terminalJobs';
import { toolDisplayName } from '../../lib/tool';
import { autoAcceptGrant } from '../../lib/autoAccept';
import { useProjectSessions } from '../../hooks/useProjectSessions';
import { useLatestRef } from '../../hooks/useLatestRef';
import AutoAcceptConfirmModal from '../AutoAcceptConfirmModal';
import { ProjectMetrics } from '../SessionMetrics';
import ProjectWaitTime from './ProjectWaitTime';
import ProjectOrganise from './ProjectOrganise';
import ProjectSettings from './ProjectSettings';
import DetailSessionRow from './DetailSessionRow';
import ProjectDangerZone from './ProjectDangerZone';
import ProjectExport from './ProjectExport';
import TerminalThemePicker from './TerminalThemePicker';
import styles from '../DetailPanel.module.css';

// Mirrors `trash::UNDO_WINDOW` in the backend (the actual authority); this
// only drives the banner countdown — `undo_delete` returning `false` wins on drift.
const UNDO_WINDOW_MS = 10_000;

// Ended sessions are a tail, not a history view — the full list lives in the
// transcript search.
const MAX_ENDED_ROWS = 10;

interface ProjectDetailProps {
  project: Project;
  onNewSession?: (initialPath?: string) => void;
  /** Open the fan-out modal anchored at this project's directory. */
  onFanOut?: (initialPath?: string) => void;
}

/** What "Default" resolves to right now, named rather than left invisible. */
function describeGlobalNotifications(n: NotificationsConfig): string {
  if (!n.enabled) return 'notifications are off';
  const kinds = [n.notify_on_finish && 'finished', n.notify_on_waiting && 'waiting'].filter(
    Boolean,
  );
  return kinds.length === 0 ? 'no notification kinds enabled' : kinds.join(' + ');
}

export default function ProjectDetail({ project, onNewSession, onFanOut }: ProjectDetailProps) {
  const {
    openTab,
    upsertSession,
    setSupportingTerminals,
    updateProjectAutoAccept,
    updateProjectTerminalTheme,
    updateProjectTranscripts,
    updateProjectNotifications,
    removeProject,
    removeSession,
    globalTerminalTheme,
    transcriptsDefault,
    notifications,
  } = useDomainStore(
    useShallow((s) => ({
      openTab: s.openTab,
      upsertSession: s.upsertSession,
      setSupportingTerminals: s.setSupportingTerminals,
      updateProjectAutoAccept: s.updateProjectAutoAccept,
      updateProjectTerminalTheme: s.updateProjectTerminalTheme,
      updateProjectTranscripts: s.updateProjectTranscripts,
      updateProjectNotifications: s.updateProjectNotifications,
      removeProject: s.removeProject,
      removeSession: s.removeSession,
      globalTerminalTheme: s.appearance.terminal_theme,
      transcriptsDefault: s.transcripts.enabled,
      notifications: s.notifications,
    })),
  );
  const { setSelection, showUndo } = useUiStore(
    useShallow((s) => ({ setSelection: s.setSelection, showUndo: s.showUndo })),
  );

  const [projectSessions, setProjectSessions] = useProjectSessions(project.id);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [armedSessionId, setArmedSessionId] = useState<number | null>(null);
  // Project id awaiting the enable-Auto-Accept confirmation, or null.
  const [autoAcceptConfirmFor, setAutoAcceptConfirmFor] = useState<number | null>(null);
  // Session awaiting the one-off resume-with-auto-accept confirmation, or null.
  const [pendingAutoAcceptResume, setPendingAutoAcceptResume] = useState<Session | null>(null);
  const autoAcceptInFlight = useRef(false);
  const deleteInFlight = useRef(false);
  const sessionDeleteInFlight = useRef<Set<number>>(new Set());

  // Prevents an armed row from one project persisting across navigation.
  useEffect(() => {
    setDeleteArmed(false);
    setArmedSessionId(null);
  }, [project.id]);

  const resumeSession = useCallback(
    (session: Session, autoAcceptOverride?: boolean) =>
      resumeSessionAndSelect(
        session,
        { openTab, setSelection, upsertSession, setSupportingTerminals },
        autoAcceptOverride,
      ),
    [openTab, setSelection, upsertSession, setSupportingTerminals],
  );

  const selectTheme = useCallback(
    async (projectId: number, themeName: string | null) => {
      // Optimistic update; revert on error so the swatch highlight tracks DB state.
      const previous = project.terminal_theme;
      updateProjectTerminalTheme(projectId, themeName);
      try {
        await invoke('update_project_terminal_theme', { projectId, theme: themeName });
      } catch (err) {
        notifyError('Failed to update terminal theme', err);
        updateProjectTerminalTheme(projectId, previous);
      }
    },
    [project.terminal_theme, updateProjectTerminalTheme],
  );

  const setAutoAccept = useCallback(
    async (next: boolean) => {
      if (autoAcceptInFlight.current) return;
      autoAcceptInFlight.current = true;
      try {
        await invoke('set_project_auto_accept', { projectId: project.id, enabled: next });
        updateProjectAutoAccept(project.id, next);
      } catch (err) {
        notifyError('Failed to update Auto Accept', err);
      } finally {
        autoAcceptInFlight.current = false;
      }
    },
    [project.id, updateProjectAutoAccept],
  );

  // Enabling routes through a confirmation that names the flag; disabling is the
  // safe direction and applies immediately. See AutoAcceptConfirmModal.
  const toggleAutoAccept = useCallback(
    (p: Project) => {
      if (p.auto_accept) void setAutoAccept(false);
      else setAutoAcceptConfirmFor(p.id);
    },
    [setAutoAccept],
  );

  const setTranscripts = useCallback(
    async (enabled: boolean | null) => {
      // Optimistic + revert on failure, same as the theme picker: highlight must track the DB.
      const previous = project.transcripts_enabled;
      updateProjectTranscripts(project.id, enabled);
      try {
        await invoke('set_project_transcripts_enabled', { projectId: project.id, enabled });
      } catch (err) {
        notifyError('Failed to update transcript recording', err);
        updateProjectTranscripts(project.id, previous);
      }
    },
    [project.id, project.transcripts_enabled, updateProjectTranscripts],
  );

  const setNotifications = useCallback(
    async (mode: NotificationMode | null) => {
      // Same optimistic + revert pattern as above.
      const previous = project.notifications_mode;
      updateProjectNotifications(project.id, mode);
      try {
        await invoke('set_project_notifications', { projectId: project.id, mode });
      } catch (err) {
        notifyError('Failed to update notifications for this project', err);
        updateProjectNotifications(project.id, previous);
      }
    },
    [project.id, project.notifications_mode, updateProjectNotifications],
  );

  /**
   * Ask, once, about the live sessions and running shell commands a delete
   * would tear down. Returns `true` without a dialog when nothing is running —
   * the friction tracks blast radius, so deleting an idle project stays a
   * single arm-click. Mirrors the close paths' check (`lib/closeSessionImpl.ts`).
   */
  const confirmTeardown = useCallback(async (targets: readonly Session[]): Promise<boolean> => {
    const live = targets.filter((s) => closeNeedsConfirmation(s.status));
    const ids = targets.map((s) => s.id);
    const jobs = await busyTerminalJobs(
      useDomainStore
        .getState()
        .supportingTerminals.filter((t) => ids.includes(t.session_id))
        .map((t) => t.id),
    );
    if (live.length === 0 && jobs.length === 0) return true;
    let label = live.length === 1 ? '1 running session' : `${live.length} running sessions`;
    if (live.length === 0) label = jobsLabel(jobs);
    else if (jobs.length > 0) label = `${label} with ${jobsLabel(jobs)}`;
    return confirmCloseSession(
      live.map((s) => s.id),
      label,
      live.length > 0 ? 'session' : 'terminal',
    );
  }, []);

  const deleteSession = useCallback(
    async (sessionId: number) => {
      if (sessionDeleteInFlight.current.has(sessionId)) return;
      sessionDeleteInFlight.current.add(sessionId);
      const session = projectSessions.find((s) => s.id === sessionId);
      const tool = session?.tool;
      try {
        if (!(await confirmTeardown(session ? [session] : []))) {
          setArmedSessionId(null);
          return;
        }
        const token = await invoke<number>('delete_session', { sessionId });
        removeSession(sessionId);
        setProjectSessions((prev) => prev.filter((s) => s.id !== sessionId));
        showUndo({
          token,
          label: tool ? `${toolDisplayName(tool)} session` : 'Session',
          expiresAt: Date.now() + UNDO_WINDOW_MS,
        });
      } catch (err) {
        notifyError('Failed to delete session', err);
      } finally {
        sessionDeleteInFlight.current.delete(sessionId);
      }
    },
    [removeSession, projectSessions, setProjectSessions, showUndo, confirmTeardown],
  );

  const deleteProject = useCallback(async () => {
    if (deleteInFlight.current) return;
    deleteInFlight.current = true;
    try {
      // A project delete tears down the project's PTYs exactly as closing does,
      // but the 10s undo restores DB rows, not processes. Run the same live-
      // process check the close paths use and, when something is running, make
      // the user confirm it by name before the delete goes through.
      if (!(await confirmTeardown(projectSessions))) {
        setDeleteArmed(false);
        return;
      }
      const token = await invoke<number>('delete_project', { projectId: project.id });
      removeProject(project.id);
      setSelection({ kind: 'none' });
      showUndo({
        token,
        label: `Project "${project.name}"`,
        expiresAt: Date.now() + UNDO_WINDOW_MS,
      });
    } catch (err) {
      notifyError('Failed to delete project', err);
      setDeleteArmed(false);
    } finally {
      deleteInFlight.current = false;
    }
  }, [
    project.id,
    project.name,
    removeProject,
    setSelection,
    showUndo,
    confirmTeardown,
    projectSessions,
  ]);

  // Ref, not `armedSessionId` directly: row callbacks below are memoised for
  // one closure per row, and depending on the state would rebuild them on each
  // arm. A `setArmedSessionId` updater isn't a substitute — React doesn't
  // evaluate it eagerly, so a value assigned there isn't readable next line.
  const armedRef = useLatestRef(armedSessionId);

  const handleRowClick = useCallback(
    (sessionId: number) => {
      // Disarm rather than resume: opening a tab under a pending confirm
      // leaves the user unsure whether the delete went through.
      if (armedRef.current === sessionId) {
        setArmedSessionId(null);
        return;
      }
      const session = projectSessions.find((s) => s.id === sessionId);
      if (session) void resumeSession(session);
    },
    [armedRef, projectSessions, resumeSession],
  );

  const handleRowAutoAcceptClick = useCallback(
    (sessionId: number) => {
      const session = projectSessions.find((s) => s.id === sessionId);
      // Resuming with auto-accept disables approvals for the whole new session,
      // so it goes through the same "name the grant" confirmation the project
      // toggle uses, scoped to this one session, rather than firing on a click.
      if (session) setPendingAutoAcceptResume(session);
    },
    [projectSessions],
  );

  const handleRowIconClick = useCallback(
    (sessionId: number) => {
      if (armedRef.current === sessionId) {
        setArmedSessionId(null);
        void deleteSession(sessionId);
        return;
      }
      setArmedSessionId(sessionId);
    },
    [armedRef, deleteSession],
  );

  const active = projectSessions.filter((s) => s.status === 'active' || s.status === 'waiting');
  const ended = projectSessions.filter((s) => s.status === 'ended' || s.status === 'crashed');
  // Most recent session whose tool has an auto-accept mechanism, so the hint
  // and confirmation dialog can name it. `null` for shell-only projects.
  const autoAcceptCapableTool =
    [...active, ...ended].find((s) => autoAcceptGrant(s.tool) !== null)?.tool ?? null;

  return (
    <div className={styles.panel} role="region" aria-label={`Project details: ${project.name}`}>
      <div className={styles.projectName}>{project.name}</div>
      <div className={styles.projectPath}>{project.path}</div>
      <button
        type="button"
        className={styles.newSessionRow}
        onClick={() => onNewSession?.(project.path)}
        aria-label={`New session in ${project.name}`}
      >
        <span className={styles.newSessionPlus}>+</span>
        <span className={styles.newSessionLabel}>New Session…</span>
      </button>
      <button
        type="button"
        className={styles.newSessionRow}
        onClick={() => onFanOut?.(project.path)}
        aria-label={`Fan out in ${project.name}`}
      >
        <span className={styles.newSessionPlus}>⋔</span>
        <span className={styles.newSessionLabel}>Fan Out…</span>
      </button>

      {active.length > 0 && (
        <div role="list" aria-label="Active sessions">
          <div className={styles.listLabel}>Active</div>
          {active.map((s) => (
            <DetailSessionRow
              key={s.id}
              session={s}
              variant="active"
              isArmed={armedSessionId === s.id}
              onRowClick={handleRowClick}
              onIconClick={handleRowIconClick}
              onAutoAcceptClick={handleRowAutoAcceptClick}
            />
          ))}
        </div>
      )}
      {ended.length > 0 && (
        <div role="list" aria-label="Previous sessions">
          <div className={styles.listLabelSpaced}>Previous Sessions</div>
          {ended.slice(0, MAX_ENDED_ROWS).map((s) => (
            <DetailSessionRow
              key={s.id}
              session={s}
              variant="ended"
              isArmed={armedSessionId === s.id}
              onRowClick={handleRowClick}
              onIconClick={handleRowIconClick}
              onAutoAcceptClick={handleRowAutoAcceptClick}
            />
          ))}
        </div>
      )}

      <ProjectMetrics projectId={project.id} />
      <ProjectWaitTime projectId={project.id} />

      <ProjectSettings
        project={project}
        capableTool={autoAcceptCapableTool}
        onToggleAutoAccept={toggleAutoAccept}
        onSetTranscripts={(enabled) => void setTranscripts(enabled)}
        transcriptsDefault={transcriptsDefault}
        onSetNotifications={(mode) => void setNotifications(mode)}
        notificationsDefault={describeGlobalNotifications(notifications)}
      />
      {autoAcceptConfirmFor === project.id && (
        <AutoAcceptConfirmModal
          projectName={project.name}
          tool={autoAcceptCapableTool}
          onCancel={() => setAutoAcceptConfirmFor(null)}
          onConfirm={() => {
            setAutoAcceptConfirmFor(null);
            void setAutoAccept(true);
          }}
        />
      )}
      {pendingAutoAcceptResume !== null && (
        <AutoAcceptConfirmModal
          scope="session"
          tool={pendingAutoAcceptResume.tool}
          onCancel={() => setPendingAutoAcceptResume(null)}
          onConfirm={() => {
            const session = pendingAutoAcceptResume;
            setPendingAutoAcceptResume(null);
            // Explicit `true` override, not the project setting, so
            // `projects.auto_accept` stays untouched.
            void resumeSession(session, true);
          }}
        />
      )}

      <ProjectOrganise project={project} />

      <ProjectExport projectId={project.id} projectName={project.name} />

      <TerminalThemePicker
        projectId={project.id}
        selectedTheme={project.terminal_theme}
        globalTheme={globalTerminalTheme}
        onSelect={selectTheme}
      />

      <ProjectDangerZone
        projectName={project.name}
        armed={deleteArmed}
        onArm={() => setDeleteArmed(true)}
        onCancel={() => setDeleteArmed(false)}
        onConfirm={() => void deleteProject()}
      />
    </div>
  );
}
