import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import { toolDisplayName } from '../lib/tool';
import {
  findMatchLines,
  highlightSegments,
  stepMatch,
  transcriptExportFilename,
} from '../lib/transcripts';
import { notifyError, notifyInfo, notifySaved } from '../lib/notifications';
import { formatError } from '../lib/errors';
import { copyToClipboard } from '../lib/clipboard';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import styles from './TranscriptViewer.module.css';
import type { RedactionReport, SessionSecretReport } from '../types';
import { redactionWarning } from '../lib/redactionNotice';
import { onSubmitKey } from '../lib/imeSubmit';

/**
 * Reader for a session's stored transcript.
 *
 * Rendered as a modal from `App`, not inside `DetailPanel`: its openers (the
 * detail panel's "View transcript", a command-palette search hit) live in
 * different subtrees, and the panel is only mounted when no tabs are visible.
 *
 * Lines are windowed: a 1 MiB transcript is tens of thousands of lines, and
 * mounting a span per line locks the renderer. A slice around the scroll
 * position is rendered instead, so the find bar jumps by *line index*, not
 * by scrolling to a DOM node that may not exist yet.
 */

// Rendered rows above and below the viewport slice. Generous enough that a
// flick-scroll doesn't outrun it, small enough that the DOM stays trivial.
const OVERSCAN = 40;
const LINE_HEIGHT = 17;
const VIEWPORT_LINES = 40;

export default function TranscriptViewer() {
  const { transcriptViewer, closeTranscriptViewer } = useUiStore(
    useShallow((s) => ({
      transcriptViewer: s.transcriptViewer,
      closeTranscriptViewer: s.closeTranscriptViewer,
    })),
  );
  const sessions = useDomainStore((s) => s.sessions);
  const projects = useDomainStore((s) => s.projects);

  const sessionId = transcriptViewer?.sessionId ?? null;
  const [text, setText] = useState<string | null>(null);
  // A load failure, kept apart from `text === null` so the body can say what
  // actually happened instead of "no transcript stored", which is a different
  // (and false) statement.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  // The redaction warning awaiting the user's answer before an export resumes.
  const [exportWarning, setExportWarning] = useState<string | null>(null);
  // The "secrets seen" panel: where credential-shaped runs sit, line numbers
  // only, plus the one-click purge. Never part of an export.
  const [secretReport, setSecretReport] = useState<SessionSecretReport | null>(null);
  const [secretsOpen, setSecretsOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Stays mounted while closed (renders null), so both halves of the
  // `aria-modal` contract gate on open state, not the ref alone. Restore
  // before trap: capture must precede any focus the trap moves.
  useRestoreFocus(transcriptViewer !== null);
  useFocusTrap(dialogRef, transcriptViewer !== null);
  useModalDismiss(closeTranscriptViewer, transcriptViewer !== null);

  // Seed the find bar from the search that opened the viewer, and reset the
  // per-transcript state whenever a different session is opened.
  useEffect(() => {
    setQuery(transcriptViewer?.query ?? '');
    setMatchIndex(0);
    setScrollTop(0);
    setSecretReport(null);
    setSecretsOpen(false);
  }, [transcriptViewer?.sessionId, transcriptViewer?.query, transcriptViewer?.line]);

  useEffect(() => {
    if (sessionId === null) return;
    let cancelled = false;
    setLoading(true);
    setText(null);
    setLoadError(null);
    invoke<string | null>('get_session_transcript', { sessionId })
      .then((loaded) => {
        if (!cancelled) setText(loaded);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(formatError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const lines = useMemo(() => (text === null ? [] : text.split('\n')), [text]);
  const matches = useMemo(() => findMatchLines(text ?? '', query), [text, query]);

  // Scroll the current match to roughly a third of the way down — near enough
  // to the top to read forward from, far enough to keep preceding context.
  const scrollToLine = useCallback((line: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = Math.max(0, (line - VIEWPORT_LINES / 3) * LINE_HEIGHT);
  }, []);

  // Jump to the first hit as soon as the transcript and the seeded query are
  // both in hand; without this a palette hit opens at line 1.
  useEffect(() => {
    if (matches.length === 0) return;
    setMatchIndex(0);
    scrollToLine(matches[0]);
  }, [matches, scrollToLine]);

  // The 1-based line a search snippet was clicked on, or null. The stored
  // transcript has no message id, so this ordinal IS the identity.
  const jumpLine = transcriptViewer?.line ?? null;
  // Land on that exact line. Declared after the first-hit effect above, so it
  // runs later and a specific line wins over the phrase's first match.
  // `scrollToLine` takes a 0-based index; the store carries the 1-based one.
  useEffect(() => {
    if (jumpLine === null || text === null) return;
    scrollToLine(jumpLine - 1);
  }, [jumpLine, text, scrollToLine]);

  const goToMatch = useCallback(
    (delta: number) => {
      if (matches.length === 0) return;
      const next = stepMatch(matches, matchIndex, delta);
      setMatchIndex(next);
      scrollToLine(matches[next]);
    },
    [matches, matchIndex, scrollToLine],
  );

  // `sessionId` is null until opened; a keyed lookup has to say so explicitly.
  const sessionForExport = sessionId === null ? undefined : indexById(sessions).get(sessionId);
  const projectForExport = sessionForExport
    ? indexById(projects).get(sessionForExport.project_id)
    : undefined;

  /**
   * Write the transcript to a user-chosen Markdown file.
   *
   * This side picks the filename and reports where it landed.
   */
  /** Write the transcript to the chosen path. Split from the entry point so the
   *  redaction confirmation can resume the export after the user accepts it. */
  const writeTranscript = useCallback(async () => {
    if (sessionId === null || sessionForExport === undefined) return;
    try {
      const target = await save({
        defaultPath: transcriptExportFilename(
          projectForExport?.name,
          sessionForExport.tool,
          sessionForExport.started_at,
        ),
        filters: [{ name: 'Markdown', extensions: ['md', 'txt'] }],
      });
      // A cancelled dialog returns null. Not an error, and not worth a banner.
      if (target === null) return;
      const written = await invoke<string>('export_session_transcript', {
        sessionId,
        path: target,
      });
      notifySaved(written);
    } catch (err) {
      notifyError('Failed to export transcript', err);
    }
  }, [sessionId, sessionForExport, projectForExport]);

  const exportTranscript = useCallback(async () => {
    if (sessionId === null || sessionForExport === undefined) return;
    try {
      // Redaction is shape-based and can miss an unprefixed secret, so the
      // warning is raised before the file lands on disk, not after. A failed
      // preview doesn't block export — unknown redaction is a reason to warn,
      // not refuse. The warning is an in-app confirm: `window.confirm` never
      // fires under WKWebView (the dialog plugin replaces it with an async
      // function whose Promise is always truthy), so it exported silently.
      const report = await invoke<RedactionReport>('preview_transcript_redaction', {
        sessionId,
      }).catch(() => null);
      const warning = report && redactionWarning(report);
      if (warning) {
        setExportWarning(warning);
        return;
      }
      await writeTranscript();
    } catch (err) {
      notifyError('Failed to export transcript', err);
    }
  }, [sessionId, sessionForExport, writeTranscript]);

  // Same document `export_session_transcript` writes, including the redaction
  // pass — the clipboard is an export. The redaction *preview* is skipped
  // here: the confirm dialog exists because a file is hard to take back,
  // while a clipboard is overwritten by the next copy.
  const copyTranscript = useCallback(async () => {
    if (sessionId === null) return;
    try {
      copyToClipboard(await invoke<string>('session_transcript_markdown', { sessionId }));
    } catch (err) {
      notifyError('Failed to copy transcript', err);
    }
  }, [sessionId]);

  /** Where the stored transcript holds credential-shaped runs. Fetched on
   *  demand — the panel is opened rarely — and line numbers only, never the
   *  values. */
  const openSecrets = useCallback(async () => {
    if (sessionId === null) return;
    setSecretsOpen(true);
    try {
      setSecretReport(await invoke<SessionSecretReport>('session_secret_report', { sessionId }));
    } catch (err) {
      notifyError('Failed to scan transcript for secrets', err);
    }
  }, [sessionId]);

  /** Purge is irreversible and sits beside Close, so it asks first. */
  const [confirmPurge, setConfirmPurge] = useState(false);

  /** Delete the stored transcript. The session row, its history and its cost
   *  stay; only the output that held a secret goes. */
  const purgeTranscript = useCallback(async () => {
    if (sessionId === null) return;
    setConfirmPurge(false);
    try {
      await invoke('purge_session_transcript', { sessionId });
      setText(null);
      setSecretReport(null);
      setSecretsOpen(false);
      notifyInfo('Transcript purged', 'The stored output for this session was deleted.');
    } catch (err) {
      notifyError('Failed to purge transcript', err);
    }
  }, [sessionId]);

  if (transcriptViewer === null) return null;

  const session = indexById(sessions).get(transcriptViewer.sessionId);
  const project = session ? indexById(projects).get(session.project_id) : undefined;
  const heading = session
    ? `${project?.name ?? 'Session'} — ${toolDisplayName(session.tool)}`
    : `Session ${transcriptViewer.sessionId}`;

  const first = Math.max(0, Math.floor(scrollTop / LINE_HEIGHT) - OVERSCAN);
  const last = Math.min(lines.length, first + VIEWPORT_LINES + OVERSCAN * 2);
  const highlightLine = matches.length > 0 ? matches[matchIndex] : (jumpLine ?? 0) - 1;

  // Enter only. Escape is `useModalDismiss` above, for the same reason every
  // other dialog's is: this viewer can be open over the search view, and one
  // Escape has to close one of them.
  const onKeyDown = (e: React.KeyboardEvent) => {
    onSubmitKey(e, () => {
      e.preventDefault();
      goToMatch(e.shiftKey ? -1 : 1);
    });
  };

  return (
    <>
      {/* `aria-hidden`: a decorative click-catcher, not a control. Escape is
          the keyboard equivalent. */}
      <div className={styles.scrim} onClick={closeTranscriptViewer} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Transcript: ${heading}`}
        onKeyDown={onKeyDown}
        className={styles.panel}
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <div className={styles.heading}>{heading}</div>
            <div className={styles.subheading}>{session?.title ?? session?.cwd ?? ''}</div>
          </div>
          <input
            autoFocus
            value={query}
            placeholder="Find in transcript…"
            aria-label="Find in transcript"
            onChange={(e) => setQuery(e.target.value)}
            className={styles.search}
          />
          <span className={styles.matchCount} aria-live="polite">
            {query.trim() === ''
              ? ''
              : matches.length === 0
                ? 'no matches'
                : `${matchIndex + 1}/${matches.length}`}
          </span>
          <button
            type="button"
            onClick={() => goToMatch(-1)}
            disabled={matches.length === 0}
            aria-label="Previous match"
            className={styles.chip}
          >
            ↑
          </button>
          <button
            type="button"
            onClick={() => goToMatch(1)}
            disabled={matches.length === 0}
            aria-label="Next match"
            className={styles.chip}
          >
            ↓
          </button>
          <button
            type="button"
            onClick={() => void copyTranscript()}
            disabled={text === null || text === ''}
            aria-label="Copy transcript as Markdown"
            title="Copy as Markdown"
            className={styles.chip}
          >
            ⧉
          </button>
          <button
            type="button"
            onClick={() => void exportTranscript()}
            disabled={text === null || text === ''}
            aria-label="Export transcript to a Markdown file"
            title="Export to Markdown"
            className={styles.chip}
          >
            ⤓
          </button>
          <button
            type="button"
            onClick={() => (secretsOpen ? setSecretsOpen(false) : void openSecrets())}
            disabled={text === null || text === ''}
            aria-label="Secrets seen"
            aria-pressed={secretsOpen}
            title="Secrets seen"
            className={styles.chip}
          >
            🔑
          </button>
          <button
            type="button"
            onClick={closeTranscriptViewer}
            aria-label="Close transcript"
            className={styles.chip}
          >
            ✕
          </button>
        </div>

        {exportWarning !== null && (
          <div className={styles.exportWarning} data-testid="export-warning">
            <div className={styles.exportWarningText}>{exportWarning}</div>
            <div className={styles.exportWarningActions}>
              <button type="button" className={styles.chip} onClick={() => setExportWarning(null)}>
                Cancel
              </button>
              <button
                type="button"
                className={styles.chip}
                onClick={() => {
                  setExportWarning(null);
                  void writeTranscript();
                }}
              >
                Export anyway
              </button>
            </div>
          </div>
        )}

        {secretsOpen && (
          <div className={styles.secrets} data-testid="secrets-panel">
            <div className={styles.secretsText}>
              {secretReport === null ? (
                'Scanning transcript…'
              ) : secretReport.locations.length === 0 ? (
                'No credential-shaped values found in this transcript.'
              ) : (
                <>
                  <span>
                    {secretReport.redacted} line
                    {secretReport.redacted === 1 ? '' : 's'} matched a redaction rule;{' '}
                    {secretReport.suspected} more look credential-shaped.
                  </span>
                  <span className={styles.secretsLines}>
                    {secretReport.locations.map((loc) => (
                      <button
                        key={`${loc.line}-${loc.kind}`}
                        type="button"
                        className={styles.secretsLine}
                        data-kind={loc.kind}
                        onClick={() => scrollToLine(loc.line)}
                        title={
                          loc.kind === 'redacted'
                            ? 'A rule matched on this line'
                            : 'Credential-shaped, left in place'
                        }
                      >
                        {loc.line}
                      </button>
                    ))}
                  </span>
                </>
              )}
            </div>
            <div className={styles.secretsActions}>
              <button type="button" className={styles.chip} onClick={() => setSecretsOpen(false)}>
                Close
              </button>
              {confirmPurge ? (
                <>
                  <span role="alert">
                    Delete this session&apos;s stored output permanently? This cannot be undone.
                  </span>
                  <button
                    type="button"
                    className={styles.chip}
                    onClick={() => setConfirmPurge(false)}
                    autoFocus
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    className={styles.chip}
                    data-danger="true"
                    onClick={() => {
                      setConfirmPurge(false);
                      void purgeTranscript();
                    }}
                  >
                    Delete permanently
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={styles.chip}
                  onClick={() => setConfirmPurge(true)}
                  disabled={secretReport === null}
                >
                  Purge transcript…
                </button>
              )}
            </div>
          </div>
        )}

        <div
          ref={scrollRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className={styles.body}
        >
          {loading && <Notice>Loading transcript…</Notice>}
          {!loading && loadError !== null && (
            <Notice>Couldn&apos;t load the transcript: {loadError}</Notice>
          )}
          {!loading && loadError === null && text === null && (
            <Notice>
              No transcript stored for this session. Transcripts are recorded from the moment a
              session runs inside ShibaTerm — sessions imported from another terminal have none.
            </Notice>
          )}
          {/* `''` is the empty transcript; `lines` is `['']` for it, so the
              line list cannot answer this. */}
          {!loading && text === '' && <Notice>This session produced no output.</Notice>}
          {!loading && text !== null && text !== '' && (
            <div className={styles.spacer} style={{ height: lines.length * LINE_HEIGHT }}>
              <div className={styles.window} style={{ top: first * LINE_HEIGHT }}>
                {lines.slice(first, last).map((line, i) => {
                  const lineNo = first + i;
                  const isCurrent = lineNo === highlightLine;
                  return (
                    <div
                      key={lineNo}
                      className={styles.line}
                      data-current={isCurrent || undefined}
                      style={{ height: LINE_HEIGHT }}
                    >
                      <span className={styles.lineNumber}>{lineNo + 1}</span>
                      <span className={styles.lineText}>
                        {highlightSegments(line, query).map((seg, si) =>
                          seg.match ? (
                            <span key={si} className={styles.match}>
                              {seg.text}
                            </span>
                          ) : (
                            <span key={si}>{seg.text}</span>
                          ),
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return <div className={styles.notice}>{children}</div>;
}
