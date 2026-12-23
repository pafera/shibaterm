import { memo } from 'react';
import { Project, Session, SupportingTerminal, Tool } from '../../types';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { activityLine } from '../../lib/sessionActivity';
import { contextLabel } from '../../lib/sessionContext';
import { isInterestingProcess } from '../../lib/processes';
import { sessionLabel } from '../../lib/tool';
import { sessionAccessibleName } from '../../lib/sessionLabel';
import { parentDirLabel } from '../../lib/paths';
import { displayStatus, statusDot, statusLabel } from '../../lib/sessionStatus';
import { formatDuration } from '../../lib/metrics';
import { useSecondsClock } from '../../hooks/useSecondsClock';
import styles from '../Sidebar.module.css';
import CloseIcon from './CloseIcon';

/** What a click on a row whose transcript is gone says, instead of resuming
 * into a tool error with no ShibaTerm context. */
const TRANSCRIPT_MISSING_TITLE = 'Transcript is gone';
const TRANSCRIPT_MISSING_BODY =
  'The saved conversation for this session has been deleted or moved outside ShibaTerm. ' +
  'Resuming would fail inside the tool or open a blank session instead of continuing this one.';

interface SessionRowProps {
  session: Session;
  project: Project | undefined;
  /** Restored by startup but not yet spawned. Carried only in the row's accessible name — no visible label. */
  dormant: boolean;
  /** Tool to label the row with — may differ from `session.tool`; see `detectAiToolBySession`. */
  displayTool: Tool;
  /** Show the parent directory to disambiguate a duplicated project name. */
  showPath: boolean;
  selected: boolean;
  /** Ticked for a bulk action. Independent of `selected`, which is what the detail panel shows. */
  checked: boolean;
  terminals: SupportingTerminal[];
  onResume: (session: Session) => void;
  onToggleChecked: (sessionId: number) => void;
  onClose: (sessionId: number) => void;
  onResumeTerminal: (terminal: SupportingTerminal) => void;
  onCloseTerminal: (terminalId: number) => void;
}

// Memoised. Progress/activity/unread are read here via selector, not passed
// as props (same reason as `TerminalRowInner` below): those records are
// replaced wholesale on every monitor write, which would re-render every row whenever any session's value changed.
function SessionRow({
  session,
  project,
  dormant,
  displayTool,
  showPath,
  selected,
  checked,
  terminals,
  onResume,
  onToggleChecked,
  onClose,
  onResumeTerminal,
  onCloseTerminal,
}: SessionRowProps) {
  const progress = useDomainStore((s) => s.progressBySession[session.id]);
  const activity = useDomainStore((s) => s.activityBySession[session.id]);
  const context = useDomainStore((s) => s.contextBySession[session.id]);
  const unread = useDomainStore((s) => s.unreadSessions[session.id] ?? false);
  const stuckSince = useDomainStore((s) => s.stuckSince[session.id]);
  const pushInAppNotification = useUiStore((s) => s.pushInAppNotification);
  const projectName = project?.name ?? 'Unknown';
  const shown = displayStatus(session);
  const dot = statusDot(shown);
  // What is being approved outranks the activity line: it is the question.
  const line =
    shown === 'approval' && session.pending_approval
      ? {
          text: `Approve? ${session.pending_approval}`,
          ariaLabel: `Needs approval: ${session.pending_approval}`,
        }
      : activityLine(session.status, activity, progress);

  // A discovery scan already confirmed the transcript file is gone — resuming
  // would fail inside the tool with no ShibaTerm message, or (for Claude Code)
  // silently open a blank session instead of this one. Explained here rather
  // than after the spawn, since nothing downstream of the click can tell the
  // difference between "gone" and "just never resumed".
  const handleResume = () => {
    if (session.transcript_missing) {
      pushInAppNotification({
        kind: 'error',
        title: TRANSCRIPT_MISSING_TITLE,
        body: TRANSCRIPT_MISSING_BODY,
        session_id: 0,
        pane_id: null,
      });
      return;
    }
    onResume(session);
  };

  return (
    <div role="listitem">
      <div className={styles.row} data-selected={selected || undefined}>
        {/* A sibling of the row body, not inside it: a checkbox nested in a
            button is an interactive element inside another, and clicking it
            would also resume the session. */}
        <input
          type="checkbox"
          className={styles.rowCheckbox}
          checked={checked}
          onChange={() => onToggleChecked(session.id)}
          aria-label={`Select session for bulk actions: ${projectName} — ${session.tool}`}
        />
        <button
          type="button"
          className={styles.rowBody}
          onClick={handleResume}
          // Shared with the tab strip and the terminal pane — see
          // `sessionAccessibleName` — so the same session reads identically
          // wherever it's announced. Remote host and unread are positional
          // suffixes the caller appends, same as the tab strip's own.
          aria-label={`${sessionAccessibleName(session, projectName, { dormant })}${
            session.remote_host ? `, on ${session.remote_host}` : ''
          }${unread ? ', unread' : ''}${
            session.transcript_missing ? `, ${TRANSCRIPT_MISSING_TITLE.toLowerCase()}` : ''
          }`}
          aria-current={selected ? 'true' : undefined}
        >
          <span
            className={styles.statusDot}
            style={{ color: dot.color }}
            aria-label={`Status: ${statusLabel(shown)}`}
          >
            {dot.char}
          </span>
          <span className={styles.rowText}>
            <span className={styles.rowTitle}>
              {unread && <span className={styles.unreadDot} aria-hidden="true" />}
              {sessionLabel(projectName, displayTool)}
              {/* Otherwise a remote session's row looked identical to a local one in a list of twelve. */}
              {session.remote_host && (
                <span className={styles.remoteBadge} title={`Runs on ${session.remote_host}`}>
                  ⇄ {session.remote_host}
                </span>
              )}
              {session.transcript_missing && (
                <span className={styles.transcriptMissingBadge} title={TRANSCRIPT_MISSING_BODY}>
                  ⚠ transcript gone
                </span>
              )}
              {stuckSince !== undefined && <StuckBadge since={stuckSince} />}
              {session.title && <span className={styles.rowTitleSuffix}>{session.title}</span>}
            </span>
            {showPath && project && (
              <span className={styles.rowSubtitle}>{parentDirLabel(project.path)}</span>
            )}
            {session.git_branch && (
              <span className={styles.rowBranch} title={session.git_branch}>
                ⑂ {session.git_branch}
              </span>
            )}
            {context && session.status !== 'ended' && (
              <span className={styles.rowSubtitle} title="Context in use">
                {contextLabel(context)}
              </span>
            )}
            {line && (
              <span className={styles.rowProgress} aria-label={line.ariaLabel} title={line.text}>
                {line.text}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          className={styles.closeButton}
          onClick={() => onClose(session.id)}
          aria-label={`Close session: ${session.tool}`}
        >
          <CloseIcon />
        </button>
      </div>

      {terminals.length > 0 && (
        <div role="list" aria-label={`Terminals for ${projectName} — ${session.tool}`}>
          {terminals.map((t) => (
            <TerminalRow
              key={t.id}
              terminal={t}
              onResume={onResumeTerminal}
              onClose={onCloseTerminal}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default memo(SessionRow);

/**
 * How long a session has been hung. A leaf of its own because the row is
 * memoised: the duration has to come from the shared clock, or it stays at
 * whatever it read when the row last rendered.
 */
function StuckBadge({ since }: { since: number }) {
  const now = useSecondsClock();
  return (
    <span
      className={styles.stuckBadge}
      title="Active, but its transcript has not moved — the tool may be hung"
    >
      ⧗ stuck {formatDuration((now - since) / 1000)}
    </span>
  );
}

interface TerminalRowProps {
  terminal: SupportingTerminal;
  onResume: (terminal: SupportingTerminal) => void;
  onClose: (terminalId: number) => void;
}

// Reads its own active process from the store instead of the whole
// `terminalActiveProcesses` record — that's rewritten on every shell prompt
// of any terminal, which would make the memo below useless.
function TerminalRowInner({ terminal, onResume, onClose }: TerminalRowProps) {
  const activeProcess = useDomainStore((s) => s.terminalActiveProcesses[terminal.id] ?? null);
  // Mirror TabBar: dot alongside (not replacing) the `›` marker, so the row still scans as a terminal.
  const showDot = isInterestingProcess(activeProcess);

  return (
    <div role="listitem" className={`${styles.row} ${styles.rowIndented}`}>
      <button
        type="button"
        className={styles.rowBody}
        onClick={() => onResume(terminal)}
        aria-label={`Resume terminal: ${terminal.label}`}
      >
        <span className={styles.terminalMarker} aria-hidden="true">
          ›
        </span>
        {showDot && (
          <span
            className={styles.activityDot}
            title={activeProcess ?? undefined}
            aria-label={`Running: ${activeProcess}`}
          />
        )}
        <span className={styles.terminalLabel} title={terminal.label}>
          {terminal.label}
        </span>
        {showDot && <span className={styles.terminalJob}>running {activeProcess}</span>}
      </button>
      <button
        type="button"
        className={styles.closeButton}
        onClick={() => onClose(terminal.id)}
        aria-label={`Close terminal: ${terminal.label}`}
      >
        <CloseIcon />
      </button>
    </div>
  );
}

const TerminalRow = memo(TerminalRowInner);
