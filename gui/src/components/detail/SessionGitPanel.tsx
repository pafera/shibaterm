import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type {
  ModelSpend,
  RevertOutcome,
  Session,
  SessionDiff,
  SessionGitContext,
  SessionSpend,
} from '../../types';
import { notifyError } from '../../lib/notifications';
import { copyToClipboard } from '../../lib/clipboard';
import { formatTokens, formatUsd, totalTokens } from '../../lib/tokens';
import { useUiStore } from '../../stores/ui';
import SessionDiffViewer from './SessionDiffViewer';
import NoCostBadge from '../NoCostBadge';
import styles from '../SessionMetrics.module.css';
import Placeholder from '../Placeholder';

/**
 * What a session did to the repository: branch, commits landed in its window,
 * files touched. Fetched on selection, never cached — the answer changes
 * whenever the user commits, so a stale commit list would mislead.
 * Uses the shared `SessionMetrics.module.css` row vocabulary.
 */

/** How many commits and files the panel renders before collapsing the rest. */
const VISIBLE_ROWS = 6;

export default function SessionGitPanel({ session }: { session: Session }) {
  const [context, setContext] = useState<SessionGitContext | null>(null);
  const [loading, setLoading] = useState(false);
  const [diff, setDiff] = useState<SessionDiff | null>(null);
  // Arm/confirm pair, mirroring project delete — the only control here that changes the repo.
  const [revertArmed, setRevertArmed] = useState(false);
  const [revertNote, setRevertNote] = useState<string | null>(null);

  useEffect(() => {
    // Stale-response guard: git shells out slower than session switches can happen.
    let cancelled = false;
    setContext(null);
    setLoading(true);
    invoke<SessionGitContext>('get_session_git_context', { sessionId: session.id })
      .then((ctx) => {
        if (!cancelled) setContext(ctx);
      })
      .catch((err) => {
        if (!cancelled) notifyError('Failed to read git context', err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [session.id]);

  // Drop prior session's leftover UI state, or a revert note gets attributed to the wrong repo.
  useEffect(() => {
    setDiff(null);
    setRevertArmed(false);
    setRevertNote(null);
  }, [session.id]);

  const openDiff = useCallback(async () => {
    try {
      setDiff(await invoke<SessionDiff>('get_session_diff', { sessionId: session.id }));
    } catch (err) {
      notifyError('Failed to read the session diff', err);
    }
  }, [session.id]);

  const runRevert = useCallback(async () => {
    setRevertArmed(false);
    try {
      const outcome = await invoke<RevertOutcome>('revert_session_commits', {
        sessionId: session.id,
      });
      setRevertNote(
        outcome.refused ??
          `Reverted ${outcome.reverted} commit${outcome.reverted === 1 ? '' : 's'}. Undo with git reset --hard HEAD~${outcome.reverted}.`,
      );
      // Stale either way: new commits on success, moved worktree state on refusal.
      setContext(
        await invoke<SessionGitContext>('get_session_git_context', { sessionId: session.id }),
      );
    } catch (err) {
      notifyError('Failed to revert this session', err);
    }
  }, [session.id]);

  // "Reading the repository" (panel exists, loading) vs "not a repository"
  // (panel doesn't exist) — most shell sessions aren't in a worktree.
  if (loading && context === null) {
    return <Placeholder state="loading">Reading the repository…</Placeholder>;
  }
  if (context === null || !context.is_repo) return null;

  const startBranch = session.git_branch;
  const branchMoved =
    startBranch !== null &&
    context.current_branch !== null &&
    startBranch !== context.current_branch;

  // Null when either endpoint is missing, which disables every action below (all act on this range).
  const range =
    session.git_head_start !== null && context.head !== null
      ? `${session.git_head_start}..${context.head}`
      : null;
  const canRevert = range !== null && context.commits.length > 0;
  const repoRoot = context.repo_root;

  return (
    <div className={styles.group} role="group" aria-label="Session git context">
      <div className={styles.heading}>Git</div>

      {startBranch !== null && <Row label="Started on" value={startBranch} />}
      {/* Both branches only when they disagree — repeating one value under two labels isn't information. */}
      {branchMoved && <Row label="Now on" value={context.current_branch ?? ''} />}
      {startBranch === null && context.current_branch !== null && (
        <Row label="Branch" value={context.current_branch} />
      )}

      {context.spend !== null ? (
        <SpendRow spend={context.spend} />
      ) : session.tool === 'shibacode' ? (
        <Row label="Cost" value={<NoCostBadge tool="shibacode" />} />
      ) : null}

      {context.spend !== null && <ModelCostRows sessionId={session.id} />}

      <Section
        title={`Commits${context.commits_truncated ? ` (first ${VISIBLE_ROWS}+)` : ''}`}
        empty="No commits landed while this session ran."
        count={context.commits.length}
      >
        {context.commits.slice(0, VISIBLE_ROWS).map((commit) => (
          <Row
            key={commit.sha}
            label={commit.short_sha}
            value={commit.subject}
            title={`${commit.subject}\n${commit.author} · ${commit.timestamp}`}
          />
        ))}
        {context.commits.length > VISIBLE_ROWS && (
          <div className={styles.note}>
            +{context.commits.length - VISIBLE_ROWS} more
            {context.commits_truncated ? ', and more beyond the fetch limit' : ''}.
          </div>
        )}
      </Section>

      {context.diff_unavailable !== null ? (
        // A reason, never an empty list: "no files changed" and "can't tell you" must not look identical.
        <div className={styles.note}>Changed files unavailable — {context.diff_unavailable}.</div>
      ) : (
        <Section
          title="Files changed"
          empty="No files changed in those commits."
          count={context.files.length}
        >
          {context.files.slice(0, VISIBLE_ROWS).map((file) => (
            <div key={file.path} className={styles.fileRow}>
              <Row
                label={file.path}
                value={
                  file.insertions === null || file.deletions === null
                    ? 'binary'
                    : `+${file.insertions} −${file.deletions}`
                }
                title={repoRoot === null ? file.path : `${file.path}\nClick to reveal in Finder, ⌘-click to open in your text editor`}
                // Repo-relative path only — backend resolves against worktree root
                // and refuses anything outside it. Reveals, not opens: opening runs
                // a `.command`/`.app`/`.jar`, and an agent may have just written one. See `open_session_file`.
                onClick={
                  repoRoot === null
                    ? undefined
                    : (event) => {
                        const edit = event.metaKey;
                        (edit
                          ? invoke('edit_session_file', { sessionId: session.id, path: file.path })
                          : invoke('open_session_file', { sessionId: session.id, path: file.path })
                        ).catch((err) =>
                          notifyError(edit ? 'Failed to open the file' : 'Failed to reveal the file', err),
                        );
                      }
                }
              />
              <button
                type="button"
                className={styles.fileRowFind}
                title={`Find sessions that touched ${file.path}`}
                aria-label={`Find sessions that touched ${file.path}`}
                onClick={() => useUiStore.getState().openPaletteWithQuery(`file:${file.path}`)}
              >
                ⌕
              </button>
            </div>
          ))}
          {context.files.length > VISIBLE_ROWS && (
            <div className={styles.note}>
              +{context.files.length - VISIBLE_ROWS} more
              {context.files_truncated ? ', and more beyond the fetch limit' : ''}.
            </div>
          )}
        </Section>
      )}

      {context.dirty_files.length > 0 && (
        <div className={styles.note}>
          {context.dirty_files.length} file
          {context.dirty_files.length === 1 ? '' : 's'} with uncommitted changes in the working tree
          right now — not necessarily this session&rsquo;s.
        </div>
      )}

      {/* All three actions act on the same `base..HEAD` range, so all disappear together when there isn't one. */}
      {range !== null && (
        <div className={styles.actions} role="group" aria-label="Session git actions">
          <button type="button" className={styles.action} onClick={() => void openDiff()}>
            View diff
          </button>
          <button
            type="button"
            className={styles.action}
            onClick={() => {
              copyToClipboard(range);
            }}
          >
            Copy range
          </button>
          {canRevert &&
            (revertArmed ? (
              <>
                <button
                  type="button"
                  className={styles.actionDanger}
                  onClick={() => void runRevert()}
                >
                  Confirm revert
                </button>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => setRevertArmed(false)}
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.action}
                onClick={() => setRevertArmed(true)}
                title={`Commit the inverse of this session's ${context.commits.length} commit(s)`}
              >
                Revert…
              </button>
            ))}
        </div>
      )}
      {revertArmed && (
        // Shown before the click, not after — must be read while deciding to reassure.
        <div className={styles.note}>
          This commits the inverse of {context.commits.length} commit
          {context.commits.length === 1 ? '' : 's'}. Nothing is rewritten — the originals stay in
          the history, and the revert itself can be undone.
        </div>
      )}
      {revertNote !== null && <div className={styles.note}>{revertNote}</div>}

      {diff !== null && (
        <SessionDiffViewer
          title={`${session.tool} — ${context.commits.length} commit${
            context.commits.length === 1 ? '' : 's'
          }`}
          range={range}
          diff={diff}
          onClose={() => setDiff(null)}
        />
      )}
    </div>
  );
}

/**
 * What the session cost, next to what it committed.
 *
 * Three honesty rules:
 * - No priced model means no money, not `$0.00` (backend returns `usd: null`, see `cost_of_ledger`).
 * - Per-commit figure only for a single commit; otherwise it's an average, and labeled as one.
 * - Multi-model sessions say so, rather than implying unsupported attribution.
 */
function SpendRow({ spend }: { spend: SessionSpend }) {
  if (spend.usd === null) {
    return (
      <Row
        label="Cost"
        value="not priced"
        title="This session ran on a model with no entry in the price table, so its cost is unknown rather than zero. Set one from Settings → Pricing."
      />
    );
  }
  const models = spend.by_model.length;
  const perCommit =
    spend.per_commit_usd !== null
      ? formatUsd(spend.per_commit_usd)
      : spend.commits > 1
        ? `${formatUsd(spend.usd / spend.commits)} avg`
        : null;
  return (
    <>
      <Row
        label="Cost"
        value={`~${formatUsd(spend.usd)}`}
        title={
          models > 1
            ? `Across ${models} models: ${spend.by_model
                .map((m) => `${m.model ?? 'unattributed'} ${formatTokens(totalTokens(m.usage))}`)
                .join(', ')}`
            : undefined
        }
      />
      {perCommit !== null && (
        <Row
          label={spend.commits === 1 ? 'Per commit' : `Per commit (${spend.commits})`}
          value={perCommit}
          title={
            spend.per_commit_usd !== null
              ? 'This session produced one commit, so the whole cost is attributable to it.'
              : 'An average. Nothing records which tokens went to which commit.'
          }
        />
      )}
    </>
  );
}

/**
 * The rows behind `SpendRow`'s single dollar figure — model, tokens, and
 * price — one per model the session actually used
 * (`session_model_usage` writes one row per tick's model, so a session that
 * switched models mid-run has more than one). Fetched separately from
 * `context`: it's a second command, not a field the git context already
 * carries in `spend.by_model` (which has no per-model price).
 */
function ModelCostRows({ sessionId }: { sessionId: number }) {
  const [rows, setRows] = useState<ModelSpend[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    invoke<ModelSpend[]>('get_session_model_costs', { sessionId })
      .then((r) => {
        if (!cancelled) setRows(r);
      })
      .catch((err) => {
        if (!cancelled) notifyError('Failed to load per-model costs', err);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (rows === null || rows.length === 0) return null;

  return (
    <div className={styles.toolBreakdown}>
      {rows.map((r) => (
        <Row
          key={r.model ?? '(unattributed)'}
          label={r.model ?? 'unattributed'}
          value={
            `${formatTokens(r.usage.input)} in · ${formatTokens(r.usage.output)} out` +
            (r.usage.cached > 0 ? ` · ${formatTokens(r.usage.cached)} cached` : '') +
            // No table entry for this model: tokens are real, the rate is not.
            (r.cost.unpriced_sessions > 0 ? ' · not priced' : ` · ~${formatUsd(r.cost.usd)}`)
          }
        />
      ))}
    </div>
  );
}

function Section({
  title,
  empty,
  count,
  children,
}: {
  title: string;
  empty: string;
  count: number;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.toolBreakdown}>
      <div className={styles.chartCaption}>{title}</div>
      {count === 0 ? <div className={styles.note}>{empty}</div> : children}
    </div>
  );
}

function Row({
  label,
  value,
  title,
  onClick,
}: {
  label: string;
  value: ReactNode;
  title?: string;
  onClick?: (event: { metaKey: boolean }) => void;
}) {
  // `<button>` when it does something, `<div>` when it doesn't — a div with
  // `role="button"` would need its own keyboard activation (see `lib/aria.ts`).
  if (onClick) {
    return (
      <button type="button" className={styles.rowAction} title={title} onClick={onClick}>
        <span className={styles.rowLabel}>{label}</span>
        <span className={styles.rowValue}>{value}</span>
      </button>
    );
  }
  return (
    <div className={styles.row} title={title}>
      <span className={styles.rowLabel}>{label}</span>
      <span className={styles.rowValue}>{value}</span>
    </div>
  );
}
