import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { Project, Session } from '../../types';
import { timeAgo } from '../../lib/time';
import { toolDisplayName } from '../../lib/tool';
import { notifyError } from '../../lib/notifications';
import { onSubmitKey } from '../../lib/imeSubmit';
import { useUiStore } from '../../stores/ui';
import { SessionStats } from '../SessionMetrics';
import SessionGitPanel from './SessionGitPanel';
import SessionTools from './SessionTools';
import SessionTimeline from './SessionTimeline';
import SessionTagEditor from './SessionTagEditor';
import PromptQueue from './PromptQueue';
import ForkLineage from './ForkLineage';
import styles from '../DetailPanel.module.css';

// Lazy: keeps the bar-chart code out of the launch-eager bundle. See
// `App.tsx` for the same pattern applied to other panels.
const SessionCostTimeline = lazy(() => import('./SessionCostTimeline'));
// Lazy: collapsed by default, so its own chunk load lands well before anyone opens it.
const PtyDiagnostics = lazy(() => import('./PtyDiagnostics'));

interface SessionDetailProps {
  session: Session;
  project: Project | undefined;
  onNewSession?: (initialPath?: string) => void;
  /** Hand a forked session row the same follow-up (spawn, open tab, select) as `start_new_session`. */
  onForked?: (session: Session) => void;
}

/** How long the copy button acknowledges a successful copy before reverting. */
const COPIED_FEEDBACK_MS = 1600;

/**
 * The session's name, and the only place it can be changed.
 *
 * `sessions.title` is otherwise written only by the title watcher. Clearing
 * the field hands the session back to the watcher (backend treats empty title
 * as "name it again") — the only way out of a rename.
 *
 * Not updated optimistically: backend emits the same `session_title_updated`
 * event the watcher does, already applied by `useTauriEvents`.
 */
function SessionTitle({ session }: { session: Session }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const open = () => {
    setDraft(session.title ?? '');
    setEditing(true);
  };

  const commit = async (next: string) => {
    setEditing(false);
    if (next.trim() === (session.title ?? '').trim()) return;
    try {
      await invoke('rename_session', { sessionId: session.id, title: next });
    } catch (err) {
      notifyError('Could not rename this session', err);
    }
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        aria-label="Session name"
        className={styles.sessionSummaryInput}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit(draft)}
        onKeyDown={(e) => {
          onSubmitKey(e, () => void commit(draft));
          // Sets editing false before blur can fire, so Escape drops the draft rather than committing it.
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className={styles.sessionSummaryButton}
      onClick={open}
      title="Rename this session"
      aria-label={session.title ? `Rename session: ${session.title}` : 'Name this session'}
    >
      {session.title ?? <span className={styles.sessionSummaryEmpty}>Name this session…</span>}
    </button>
  );
}

export default function SessionDetail({
  session,
  project,
  onNewSession,
  onForked,
}: SessionDetailProps) {
  const openTranscriptViewer = useUiStore((s) => s.openTranscriptViewer);
  const [copied, setCopied] = useState(false);
  // Asked, not derived from tool name — which tools can fork is a backend
  // property. Null (button hidden) until the answer arrives.
  const [canFork, setCanFork] = useState<boolean | null>(null);
  const [forking, setForking] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCanFork(null);
    invoke<boolean>('can_fork_session', { sessionId: session.id })
      .then((ok) => {
        if (!cancelled) setCanFork(ok);
      })
      .catch(() => {
        // Failed probe hides the button rather than offering an action of unknown availability.
        if (!cancelled) setCanFork(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session.id]);

  const forkSession = useCallback(async () => {
    setForking(true);
    try {
      const forked = await invoke<Session>('fork_session', { sessionId: session.id });
      onForked?.(forked);
    } catch (err) {
      notifyError('Could not fork this session', err);
    } finally {
      setForking(false);
    }
  }, [session.id, onForked]);

  /** Copy the resume command. Built by the backend from the same `session_resume_command` `resume_session` spawns, so it can't drift from what Enter actually launches. */
  const copyResumeCommand = useCallback(async () => {
    try {
      const command = await invoke<string>('get_session_resume_command', {
        sessionId: session.id,
      });
      await writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
    } catch (err) {
      notifyError('Could not build a resume command for this session', err);
    }
  }, [session.id]);

  const [handoffCopied, setHandoffCopied] = useState(false);
  /**
   * Copy the session's handoff pack — a bounded Markdown summary (title, tags, the last lines
   * of output, the git diff stat, and the cost) for pasting into another tool.
   */
  const copyHandoffPack = useCallback(async () => {
    try {
      const markdown = await invoke<string>('session_handoff_pack', {
        sessionId: session.id,
        lastN: null,
      });
      await writeText(markdown);
      setHandoffCopied(true);
      setTimeout(() => setHandoffCopied(false), COPIED_FEEDBACK_MS);
    } catch (err) {
      notifyError('Could not build a handoff pack for this session', err);
    }
  }, [session.id]);

  return (
    <div
      className={styles.sessionPanel}
      role="region"
      aria-label={`Session details: ${session.tool}`}
    >
      <button
        type="button"
        className={styles.newSessionButton}
        onClick={() => onNewSession?.(session.cwd)}
        aria-label={`New session in ${project?.name ?? 'this project'}`}
      >
        + New Session…
      </button>
      <div className={styles.sessionTool}>{toolDisplayName(session.tool)}</div>
      <div className={styles.sessionProject}>{project?.name}</div>
      <div className={styles.sessionCwd}>{session.cwd}</div>
      {/* Above branch/stats: a remote session has no local repo, so an empty
          git panel and a heuristic status are expected, not broken. */}
      {session.remote_host !== null && (
        <div className={styles.sessionRemote} title="This session runs on another machine over ssh">
          ⇄ {session.remote_host}
        </div>
      )}
      <SessionTitle session={session} />
      {/* Under the name, which is what a tag qualifies. See `lib/sessionTags.ts`. */}
      <SessionTagEditor session={session} />
      {session.git_branch && <div className={styles.sessionBranch}>⑂ {session.git_branch}</div>}
      {/* Compares diffs across the same fan-out's attempts. See `lib/fanOut.ts`. */}
      {session.fan_out_group !== null && (
        <button
          type="button"
          className={styles.resetLink}
          onClick={() => useUiStore.getState().showFanOutCompare(session.fan_out_group)}
        >
          Compare this fan-out
        </button>
      )}
      <ForkLineage session={session} />
      <div className={styles.sessionStarted}>Started {timeAgo(session.started_at)}</div>
      <button
        type="button"
        className={styles.transcriptButton}
        onClick={() => openTranscriptViewer(session.id)}
        aria-label={`View transcript for this ${toolDisplayName(session.tool)} session`}
      >
        ❝ View transcript
      </button>
      <button
        type="button"
        className={styles.transcriptButton}
        onClick={() => void copyResumeCommand()}
        aria-label="Copy the shell command that resumes this session"
      >
        {copied ? '✓ Copied' : '⧉ Copy resume command'}
      </button>
      <button
        type="button"
        className={styles.transcriptButton}
        onClick={() => void copyHandoffPack()}
        aria-label="Copy a handoff pack for this session as Markdown"
      >
        {handoffCopied ? '✓ Copied' : '⇥ Copy handoff pack'}
      </button>
      {canFork && (
        <button
          type="button"
          className={styles.transcriptButton}
          onClick={() => void forkSession()}
          disabled={forking}
          aria-label="Fork this session into a second conversation"
        >
          {forking ? '⑂ Forking…' : '⑂ Fork session'}
        </button>
      )}
      <PromptQueue session={session} />
      <SessionStats session={session} />
      <Suspense fallback={null}>
        <SessionCostTimeline sessionId={session.id} />
      </Suspense>
      <SessionTimeline sessionId={session.id} />
      <SessionTools sessionId={session.id} />
      {/* Rendered for remote sessions too: `git::GitWorktree` carries the host,
          answering over the session's own ssh connection. */}
      <SessionGitPanel session={session} />
      <Suspense fallback={null}>
        <PtyDiagnostics sessionId={session.id} />
      </Suspense>
      <div className={styles.sessionKeys}>
        <div>Enter — resume</div>
        <div>t — open shell</div>
      </div>
    </div>
  );
}
