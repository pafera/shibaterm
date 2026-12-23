import { useCallback, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { Project, Session, SupportingTerminal, Tool } from '../../types';
import { isShell } from '../../lib/tool';
import { useUiStore } from '../../stores/ui';
import { closeSessionsImpl } from '../../lib/closeSessionImpl';
import { logRejection } from '../../lib/diagnosticLog';
import { notifyError } from '../../lib/notifications';
import { MAX_TAG_LEN, normalizeTag } from '../../lib/sessionTags';
import { countRemoteSessions, formatRemoteSessionCount } from '../../lib/remoteSessionCount';
import { isImeComposing } from '../../lib/imeSubmit';
import SessionRow from './SessionRow';
import styles from '../Sidebar.module.css';

interface ActiveSessionListProps {
  sessions: Session[];
  projectById: Map<number, Project>;
  /** Restored tabs with no process behind them yet — see `sortActiveSessions`. */
  dormantSessionIds: ReadonlySet<number>;
  duplicateNames: Set<string>;
  aiToolBySession: Map<number, Tool>;
  terminalsBySession: Map<number, SupportingTerminal[]>;
  selectedSessionId: number | null;
  onResume: (session: Session) => void;
  onClose: (sessionId: number) => void;
  onResumeTerminal: (terminal: SupportingTerminal) => void;
  onCloseTerminal: (terminalId: number) => void;
  /** Open the broadcast modal, seeded with the checked sessions. */
  onBroadcast: (sessionIds: number[]) => void;
}

const NO_TERMINALS: SupportingTerminal[] = [];

export default function ActiveSessionList({
  sessions,
  projectById,
  dormantSessionIds,
  duplicateNames,
  aiToolBySession,
  terminalsBySession,
  selectedSessionId,
  onResume,
  onClose,
  onResumeTerminal,
  onCloseTerminal,
  onBroadcast,
}: ActiveSessionListProps) {
  const {
    bulkSelection,
    toggleBulkSelection,
    setBulkSelection,
    clearBulkSelection,
    hideTranscriptMissing,
    toggleHideTranscriptMissing,
  } = useUiStore(
    useShallow((s) => ({
      bulkSelection: s.bulkSelection,
      toggleBulkSelection: s.toggleBulkSelection,
      setBulkSelection: s.setBulkSelection,
      clearBulkSelection: s.clearBulkSelection,
      hideTranscriptMissing: s.hideTranscriptMissing,
      toggleHideTranscriptMissing: s.toggleHideTranscriptMissing,
    })),
  );

  const [tagging, setTagging] = useState(false);
  const [tagDraft, setTagDraft] = useState('');

  // A discovery scan already flagged these as pointing at a pruned
  // transcript; counted off the unfiltered list so the toggle's own count
  // doesn't change as a side effect of toggling it.
  const missingTranscriptCount = useMemo(
    () => sessions.filter((s) => s.transcript_missing).length,
    [sessions],
  );

  const visibleSessions = useMemo(
    () => (hideTranscriptMissing ? sessions.filter((s) => !s.transcript_missing) : sessions),
    [sessions, hideTranscriptMissing],
  );

  const remoteSessionCount = useMemo(() => countRemoteSessions(sessions), [sessions]);

  // Intersected with what is on screen: a session ticked and then ended (or
  // hidden by the filter above) is still in `bulkSelection`, and acting on it
  // would be acting on a row the user can no longer see.
  const visibleChecked = useMemo(() => {
    const onScreen = new Set(visibleSessions.map((s) => s.id));
    return bulkSelection.filter((id) => onScreen.has(id));
  }, [bulkSelection, visibleSessions]);

  const closeChecked = useCallback(() => {
    const ids = visibleChecked;
    // Cleared before the close, not after: the confirm can sit on screen a
    // while, and the ticks referring to sessions being torn down are stale
    // the moment the user says yes.
    clearBulkSelection();
    closeSessionsImpl(ids).catch(logRejection('close_sessions_bulk'));
  }, [visibleChecked, clearBulkSelection]);

  // The tag lands on every ticked session in one backend transaction, not one
  // `invoke` per row — that transaction is the whole point of the command;
  // see `db::tags::Database::set_sessions_tags`. Each affected session then
  // gets the usual `session_tags_updated` event, so the store update is the
  // same single path a one-session edit already takes.
  const commitTag = useCallback(() => {
    const tag = normalizeTag(tagDraft);
    setTagDraft('');
    setTagging(false);
    if (tag === null || visibleChecked.length === 0) return;
    invoke('set_sessions_tags', { sessionIds: visibleChecked, tags: [tag] }).catch((err) => {
      notifyError('Could not tag the selected sessions', err);
      logRejection('set_sessions_tags_bulk')(err);
    });
  }, [tagDraft, visibleChecked]);

  if (sessions.length === 0) return null;

  const allChecked = visibleChecked.length === visibleSessions.length;

  return (
    <section className={styles.section} aria-label="Active sessions">
      <div className={styles.sectionLabelRow}>
        <span className={styles.sectionLabelText}>Active Sessions</span>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {remoteSessionCount > 0 && (
            <span className={styles.remoteSessionCount}>
              {formatRemoteSessionCount(remoteSessionCount)}
            </span>
          )}
          {/* Only when it would do something: a row with nothing gone has
              nothing to hide, and the button would be a dead click. */}
          {missingTranscriptCount > 0 && (
            <button
              type="button"
              className={styles.transcriptFilterToggle}
              onClick={toggleHideTranscriptMissing}
              aria-pressed={hideTranscriptMissing}
            >
              {hideTranscriptMissing
                ? `Show gone (${missingTranscriptCount})`
                : `Hide gone (${missingTranscriptCount})`}
            </button>
          )}
        </div>
      </div>
      {/* Only once something is ticked: a permanently-visible action bar is a
          row of controls that do nothing most of the time. */}
      {visibleChecked.length > 0 && (
        <div className={styles.bulkBar} role="group" aria-label="Bulk session actions">
          <span className={styles.bulkCount}>{visibleChecked.length} selected</span>
          <button
            type="button"
            className={styles.bulkAction}
            onClick={() =>
              allChecked ? clearBulkSelection() : setBulkSelection(visibleSessions.map((s) => s.id))
            }
          >
            {allChecked ? 'None' : 'All'}
          </button>
          {tagging ? (
            <input
              autoFocus
              value={tagDraft}
              className={styles.bulkTagInput}
              placeholder="auth-refactor"
              aria-label="Tag for selected sessions"
              maxLength={MAX_TAG_LEN}
              onChange={(e) => setTagDraft(e.target.value)}
              onBlur={commitTag}
              onKeyDown={(e) => {
                // Comma is the tag column's separator, same convention as the
                // single-session chip editor.
                if ((e.key === 'Enter' && !isImeComposing(e)) || e.key === ',') {
                  e.preventDefault();
                  commitTag();
                }
                if (e.key === 'Escape') {
                  setTagDraft('');
                  setTagging(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className={styles.bulkAction}
              onClick={() => setTagging(true)}
              aria-label={`Tag ${visibleChecked.length} selected sessions`}
            >
              Tag selected
            </button>
          )}
          <button
            type="button"
            className={styles.bulkAction}
            onClick={() => onBroadcast(visibleChecked)}
            aria-label={`Broadcast a prompt to ${visibleChecked.length} selected sessions`}
          >
            Broadcast…
          </button>
          <button
            type="button"
            className={styles.bulkDanger}
            onClick={closeChecked}
            aria-label={`Close ${visibleChecked.length} selected sessions`}
          >
            Close
          </button>
        </div>
      )}
      <div role="list" aria-label="Active sessions">
        {visibleSessions.map((session) => {
          const project = projectById.get(session.project_id);
          return (
            <SessionRow
              key={session.id}
              session={session}
              project={project}
              dormant={dormantSessionIds.has(session.id)}
              // Relabel a shell row while an AI CLI runs in one of its tabs;
              // every other row keeps its own tool.
              displayTool={
                isShell(session.tool)
                  ? (aiToolBySession.get(session.id) ?? session.tool)
                  : session.tool
              }
              showPath={!!project && duplicateNames.has(project.name)}
              selected={selectedSessionId === session.id}
              checked={visibleChecked.includes(session.id)}
              terminals={terminalsBySession.get(session.id) ?? NO_TERMINALS}
              onResume={onResume}
              onToggleChecked={toggleBulkSelection}
              onClose={onClose}
              onResumeTerminal={onResumeTerminal}
              onCloseTerminal={onCloseTerminal}
            />
          );
        })}
      </div>
    </section>
  );
}
