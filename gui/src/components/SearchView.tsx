import { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/shallow';
import { useUiStore } from '../stores/ui';
import { useDomainStore } from '../stores/domain';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useHistorySearch } from '../hooks/useHistorySearch';
import { highlightSegments } from '../lib/transcripts';
import { toolDisplayName } from '../lib/tool';
import { timeAgo } from '../lib/time';
import { notifyError } from '../lib/notifications';
import { copyResumeCommandFor } from '../lib/transcriptJump';
import { FILTER_HELP } from '../lib/transcriptSearchQuery';
import Placeholder from './Placeholder';
import SearchOperatorInput from './SearchOperatorInput';
import styles from './SearchView.module.css';
import type { ConversationHit, SessionLabel, TranscriptSearchHit } from '../types';

/**
 * Search across every session's history, as a results page.
 *
 * The command palette is a *jumper* — caps at eight sessions, one line of
 * context per hit — the right shape for "take me to the thing I'm thinking
 * of", the wrong one for "what did I try last time". This adds every
 * snippet, grouped by session, with the matched phrase highlighted and a
 * click into the transcript viewer at that phrase. A second door, not a
 * replacement — same `useHistorySearch` hook answers both.
 */

/** Sessions shown. Far past the palette's eight; this is the results page. */
const HIT_LIMIT = 100;

function Highlighted({ line, phrase }: { line: string; phrase: string }) {
  return (
    <>
      {highlightSegments(line, phrase).map((segment, i) =>
        segment.match ? (
          <mark key={i} className={styles.mark}>
            {segment.text}
          </mark>
        ) : (
          <span key={i}>{segment.text}</span>
        ),
      )}
    </>
  );
}

export default function SearchView({
  onClose,
  initialQuery = '',
}: {
  onClose: () => void;
  /** Pre-fills the query box, e.g. the "failed this week" chip or palette entry. */
  initialQuery?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const panelRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(panelRef);
  useModalDismiss(onClose);

  const { openTranscriptViewer, setSelection } = useUiStore(
    useShallow((s) => ({
      openTranscriptViewer: s.openTranscriptViewer,
      setSelection: s.setSelection,
    })),
  );
  const projects = useDomainStore((s) => s.projects);
  const search = useHistorySearch(query, true, HIT_LIMIT);

  // Conversation hits arrive flat and ordered by session then `seq`; grouping
  // is what makes several turns from one session read as one answer rather than
  // as four unrelated rows.
  const conversationsBySession = useMemo(() => {
    const grouped = new Map<number, ConversationHit[]>();
    for (const hit of search.conversationHits) {
      const existing = grouped.get(hit.session_id);
      if (existing) existing.push(hit);
      else grouped.set(hit.session_id, [hit]);
    }
    return grouped;
  }, [search.conversationHits]);

  const open = (sessionId: number) => {
    openTranscriptViewer(sessionId, search.phrase);
    setSelection({ kind: 'session', id: sessionId });
    onClose();
  };

  // Landing on the exact line a snippet matched. The line ordinal is the
  // identity the stored transcript can offer — it has no message id.
  const openAtLine = (sessionId: number, line: number) => {
    openTranscriptViewer(sessionId, search.phrase, line);
    setSelection({ kind: 'session', id: sessionId });
    onClose();
  };

  const totalHits =
    search.transcriptHits.length +
    conversationsBySession.size +
    search.taggedSessions.length +
    search.failedSessions.length +
    search.branchedSessions.length;
  const hasQuery = query.trim() !== '';

  // Toggled by the chip below — `failed:on` is a flag token like `re:on`,
  // set or cleared as one word rather than hand-edited into the phrase.
  const isFailedFilterActive = /(^|\s)failed:on(?=\s|$)/.test(query);
  const toggleFailedFilter = () => {
    setQuery((q) =>
      isFailedFilterActive
        ? q.replace(/(^|\s)failed:on(?=\s|$)/, '').trim()
        : q.trim() === ''
          ? 'failed:on'
          : `${q.trim()} failed:on`,
    );
  };

  return (
    <>
      <div className={styles.scrim} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search history"
        className={styles.panel}
      >
        <div className={styles.header}>
          <SearchOperatorInput
            autoFocus
            value={query}
            onChange={setQuery}
            className={styles.input}
            placeholder="Search every session's history…"
            aria-label="Search phrase"
          />
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Close search"
          >
            ×
          </button>
        </div>

        <div className={styles.chips}>
          <button
            type="button"
            className={styles.chip}
            aria-pressed={isFailedFilterActive}
            onClick={toggleFailedFilter}
          >
            Failed this week
          </button>
        </div>

        <div className={styles.hint} data-error={search.problem ? 'true' : undefined}>
          {search.problem ??
            FILTER_HELP.map((entry, i) => (
              <span key={entry.token}>
                {i > 0 && ' · '}
                <code>{entry.token}</code> {entry.means}
              </span>
            ))}
        </div>

        <div className={styles.results}>
          {!hasQuery ? (
            <Placeholder state="empty">
              Type a phrase, or a filter on its own — <code>file:pty_manager.rs</code> finds every
              session that touched it, <code>tag:auth-refactor</code> every session you tagged,
              across projects, and <code>branch:auth-refactor</code> every session recorded on that
              branch.
            </Placeholder>
          ) : search.problem !== null ? null : search.searching && totalHits === 0 ? (
            <Placeholder state="loading">Searching…</Placeholder>
          ) : search.error !== null && totalHits === 0 ? (
            <div role="alert" className={styles.notice}>
              Search failed: {search.error}
            </div>
          ) : totalHits === 0 ? (
            <Placeholder state="empty">Nothing matched.</Placeholder>
          ) : (
            <>
              {/* Stated rather than silent: the conversation index is built in
                  the background, and an absent one means "nothing can be
                  searched", not "nothing matched". */}
              {!search.conversationIndexAvailable && (
                <div className={styles.notice}>
                  The conversation index is not available, so only terminal output was searched.
                </div>
              )}
              {/* First, and as a single group: a tag lookup is a complete
                  answer, not evidence for one, so it reads as a list of
                  sessions rather than as snippets. */}
              {search.taggedSessions.length > 0 && (
                <RowSessionGroup
                  labels={search.taggedSessions}
                  title={(n) => `${n} tagged session${n === 1 ? '' : 's'}`}
                  onOpen={open}
                />
              )}
              {search.branchedSessions.length > 0 && (
                <RowSessionGroup
                  labels={search.branchedSessions}
                  title={(n) => `${n} session${n === 1 ? '' : 's'} on this branch`}
                  onOpen={open}
                />
              )}
              {search.failedSessions.length > 0 && (
                <RowSessionGroup
                  labels={search.failedSessions}
                  title={(n) => `${n} failed this week`}
                  onOpen={open}
                />
              )}
              {search.transcriptHits.map((hit) => (
                <TranscriptGroup
                  key={`t${hit.session_id}`}
                  hit={hit}
                  phrase={search.phrase}
                  onOpen={open}
                  onOpenAtLine={openAtLine}
                />
              ))}
              {[...conversationsBySession.entries()].map(([sessionId, hits]) => (
                <ConversationGroup
                  key={`c${sessionId}`}
                  hits={hits}
                  phrase={search.phrase}
                  projectName={
                    projects.find((p) => p.id === hits[0].project_id)?.name ?? hits[0].project_name
                  }
                  onOpen={open}
                />
              ))}
            </>
          )}
        </div>
      </div>
    </>
  );
}

/**
 * Every session matching a row-property filter (`tag:`, `branch:`), as one
 * list.
 *
 * No snippets: nothing in the session *matched* — the session was labelled
 * or recorded that way. Rendering it like a transcript hit with an empty
 * snippet list would look like a search that found the session and no text
 * in it.
 */
function RowSessionGroup({
  labels,
  title,
  onOpen,
}: {
  labels: SessionLabel[];
  /** e.g. `(n) => `${n} tagged session${n === 1 ? '' : 's'}`` — pluralised by the caller,
   * since "session on this branch" can't take a trailing `s`. */
  title: (count: number) => string;
  onOpen: (sessionId: number) => void;
}) {
  return (
    <div className={styles.group}>
      <div className={styles.groupHeader}>
        <span className={styles.groupTitle}>{title(labels.length)}</span>
      </div>
      <ol className={styles.snippets}>
        {labels.map((label) => (
          <li key={label.id} className={styles.snippet}>
            <button
              type="button"
              className={styles.groupHeader}
              onClick={() => onOpen(label.id)}
              aria-label={`Open session: ${label.title ?? label.project_name}`}
            >
              <span className={styles.groupTitle}>{label.title ?? label.project_name}</span>
              <span className={styles.groupMeta}>
                {label.project_name} · {toolDisplayName(label.tool)} · {timeAgo(label.started_at)}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** One session's matching terminal output. */
function TranscriptGroup({
  hit,
  phrase,
  onOpen,
  onOpenAtLine,
}: {
  hit: TranscriptSearchHit;
  phrase: string;
  onOpen: (sessionId: number) => void;
  onOpenAtLine: (sessionId: number, line: number) => void;
}) {
  return (
    <div className={styles.group}>
      <div className={styles.headerRow}>
        <button type="button" className={styles.groupHeader} onClick={() => onOpen(hit.session_id)}>
          <span className={styles.groupTitle}>{hit.title ?? hit.project_name}</span>
          <span className={styles.groupMeta}>
            {toolDisplayName(hit.tool)} · {timeAgo(hit.started_at)} ·{' '}
            {/* `match_count` can exceed the snippets shipped — the backend caps
                per session, and saying "3 of 41" is the difference between a
                complete answer and a truncated one presented as complete. */}
            {hit.snippets.length === hit.match_count
              ? `${hit.match_count} match${hit.match_count === 1 ? '' : 'es'}`
              : `${hit.snippets.length} of ${hit.match_count} matches`}
          </span>
        </button>
        <ResumeSessionButton sessionId={hit.session_id} />
      </div>
      <ol className={styles.snippets}>
        {hit.snippets.map((snippet) => (
          <li key={snippet.line}>
            {/* The line is a jump target: clicking it opens the transcript at
                that exact message rather than at the phrase's first match. */}
            <button
              type="button"
              className={styles.snippetButton}
              onClick={() => onOpenAtLine(hit.session_id, snippet.line)}
              aria-label={`Resume at this message — open line ${snippet.line}`}
              title="Resume at this message"
            >
              <span className={styles.lineNumber}>{snippet.line}</span>
              <span className={styles.snippetText}>
                <Highlighted line={snippet.text} phrase={phrase} />
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Copy the command that resumes the session behind a hit.
 *
 * The companion to jumping to a line: the stored transcript has no per-message identity, so
 * "resume at this message" is reopening the conversation *and* landing on the line. Copying,
 * not spawning, keeps a hit's row from starting a second process against a session that may
 * already be live.
 */
function ResumeSessionButton({ sessionId }: { sessionId: number }) {
  const [copied, setCopied] = useState(false);
  const resume = async () => {
    try {
      await copyResumeCommandFor(sessionId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch (err) {
      notifyError('Could not build a resume command for this session', err);
    }
  };
  return (
    <button
      type="button"
      className={styles.chip}
      onClick={() => void resume()}
      aria-label="Copy the command that resumes this session"
      title="Resume session — copy command"
    >
      {copied ? '✓ copied' : '⧉ resume'}
    </button>
  );
}

/** One session's matching conversation turns. */
function ConversationGroup({
  hits,
  phrase,
  projectName,
  onOpen,
}: {
  hits: ConversationHit[];
  phrase: string;
  projectName: string;
  onOpen: (sessionId: number) => void;
}) {
  const first = hits[0];
  return (
    <div className={styles.group}>
      <button type="button" className={styles.groupHeader} onClick={() => onOpen(first.session_id)}>
        <span className={styles.groupTitle}>{first.title ?? projectName}</span>
        <span className={styles.groupMeta}>
          {toolDisplayName(first.tool)} · {timeAgo(first.started_at)} · {hits.length} turn
          {hits.length === 1 ? '' : 's'}
        </span>
      </button>
      <ol className={styles.snippets}>
        {hits.map((hit) => (
          <li key={hit.seq} className={styles.snippet}>
            <span className={styles.role} data-role={hit.role}>
              {hit.role}
            </span>
            <span className={styles.snippetText}>
              {/* The file a tool call targeted is the thing a `file:` search was
                  asking about, so it leads the line rather than being buried in
                  the body. */}
              {hit.file_path && <code className={styles.filePath}>{hit.file_path}</code>}
              <Highlighted line={hit.body} phrase={phrase} />
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
