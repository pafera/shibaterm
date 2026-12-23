import { useEffect, useRef, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useUiStore } from '../stores/ui';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { logRejection } from '../lib/diagnosticLog';
import { toolDisplayName } from '../lib/tool';
import { formatDuration } from '../lib/metrics';
import { formatTokens, formatUsd, hasUsage, sessionUsage, totalTokens } from '../lib/tokens';
import { statusLabel } from '../lib/sessionStatus';
import Placeholder from './Placeholder';
import NoCostBadge from './NoCostBadge';
import styles from './FanOutCompare.module.css';
import type { Session, SessionGitContext } from '../types';

/**
 * Fan-out's sessions, side by side, linked via `sessions.fan_out_group`.
 *
 * One row per variant, in creation order: branch, running or not, duration,
 * spend, and how much it changed.
 *
 * Git context is fetched **per row**, not one backend call: each is a `git`
 * invocation against a different worktree, and folding them would make the
 * whole board wait on the slowest repository. A row that hasn't answered yet
 * says so.
 */
export default function FanOutCompare({ group, onClose }: { group: string; onClose: () => void }) {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [contexts, setContexts] = useState<Record<number, SessionGitContext | null>>({});
  const panelRef = useRef<HTMLDivElement>(null);
  const setSelection = useUiStore((s) => s.setSelection);
  useRestoreFocus();
  useFocusTrap(panelRef);
  useModalDismiss(onClose);

  useEffect(() => {
    let cancelled = false;
    invoke<Session[]>('list_fan_out_group', { group })
      .then((rows) => {
        if (!cancelled) setSessions(rows);
      })
      .catch(logRejection('list_fan_out_group'));
    return () => {
      cancelled = true;
    };
  }, [group]);

  useEffect(() => {
    if (sessions === null) return;
    let cancelled = false;
    for (const session of sessions) {
      // A remote session's repository is on the far side, so there is no git
      // context to ask for — the same reason the detail panel shows none.
      if (session.remote_host !== null) continue;
      invoke<SessionGitContext>('get_session_git_context', { sessionId: session.id })
        .then((context) => {
          if (!cancelled) setContexts((prev) => ({ ...prev, [session.id]: context }));
        })
        .catch(() => {
          // A worktree that has been removed, or a session that predates git
          // capture. Recorded as "asked, no answer" so the row stops saying
          // "reading" rather than waiting forever.
          if (!cancelled) setContexts((prev) => ({ ...prev, [session.id]: null }));
        });
    }
    return () => {
      cancelled = true;
    };
  }, [sessions]);

  return (
    <>
      <div className={styles.scrim} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Fan-out comparison"
        className={styles.panel}
      >
        <div className={styles.header}>
          <span className={styles.title}>Fan-out</span>
          <button
            type="button"
            className={styles.close}
            onClick={onClose}
            aria-label="Close comparison"
          >
            ×
          </button>
        </div>

        {sessions === null ? (
          <Placeholder state="loading">Reading the fan-out…</Placeholder>
        ) : sessions.length === 0 ? (
          <Placeholder state="empty">Every session from this fan-out has been deleted.</Placeholder>
        ) : (
          <div className={styles.rows}>
            {(() => {
              const durationOf = (session: Session) =>
                session.ended_at === null
                  ? null
                  : Math.max(
                      0,
                      (new Date(session.ended_at).getTime() -
                        new Date(session.started_at).getTime()) /
                        1000,
                    );
              // Only rows with a known value compete; a still-running or
              // unpriced sibling can't be the cheapest/fastest and isn't
              // measured against one.
              const knownUsd = sessions
                .map((s) => contexts[s.id]?.spend?.usd)
                .filter((usd): usd is number => typeof usd === 'number');
              const knownSeconds = sessions.map(durationOf).filter((d): d is number => d !== null);
              const cheapestUsd = knownUsd.length >= 2 ? Math.min(...knownUsd) : null;
              const fastestSeconds = knownSeconds.length >= 2 ? Math.min(...knownSeconds) : null;

              return sessions.map((session) => {
                const asked = session.id in contexts;
                const context = contexts[session.id] ?? null;
                const usage = sessionUsage(session);
                const duration = durationOf(session);
                const usd = context?.spend?.usd ?? null;
                const usdDelta =
                  cheapestUsd !== null && usd !== null && usd !== cheapestUsd
                    ? ` (+${formatUsd(usd - cheapestUsd)} vs cheapest)`
                    : '';
                const durationDelta =
                  fastestSeconds !== null && duration !== null && duration !== fastestSeconds
                    ? ` (+${formatDuration(duration - fastestSeconds)} vs fastest)`
                    : '';
                return (
                  <div key={session.id} className={styles.row}>
                    <button
                      type="button"
                      className={styles.rowHeader}
                      onClick={() => {
                        setSelection({ kind: 'session', id: session.id });
                        onClose();
                      }}
                    >
                      <span className={styles.tool}>{toolDisplayName(session.tool)}</span>
                      {/* The branch *is* the variant here: `planFanOut` folds the
                        tool into the branch name precisely so two agents never
                        share a checkout. */}
                      {session.git_branch && (
                        <code className={styles.branch}>{session.git_branch}</code>
                      )}
                      <span className={styles.status}>{statusLabel(session.status)}</span>
                    </button>
                    <div className={styles.facts}>
                      <Fact
                        label="Ran for"
                        value={
                          duration === null ? (
                            'still running'
                          ) : (
                            <>
                              {formatDuration(duration)}
                              {durationDelta && (
                                <span className={styles.delta}>{durationDelta}</span>
                              )}
                            </>
                          )
                        }
                      />
                      <Fact
                        label="Tokens"
                        value={
                          hasUsage(usage) ? (
                            formatTokens(totalTokens(usage))
                          ) : session.tool === 'shibacode' ? (
                            <NoCostBadge tool="shibacode" />
                          ) : (
                            '—'
                          )
                        }
                      />
                      {/* From the git context, which is where this app already
                        prices a session against what it produced. `null` usd
                        means the price table covered nothing the session used
                        — deliberately not the same as $0, so it says so. */}
                      <Fact
                        label="Spend"
                        value={
                          session.tool === 'shibacode' && usd === null ? (
                            <NoCostBadge tool="shibacode" />
                          ) : usd === null ? (
                            'unpriced'
                          ) : (
                            <>
                              {formatUsd(usd)}
                              {usdDelta && <span className={styles.delta}>{usdDelta}</span>}
                            </>
                          )
                        }
                      />
                      {session.remote_host !== null ? (
                        <Fact label="Changed" value="on another machine" />
                      ) : !asked ? (
                        <Fact label="Changed" value="reading…" />
                      ) : context === null || !context.is_repo ? (
                        <Fact label="Changed" value="not a worktree" />
                      ) : context.diff_unavailable !== null ? (
                        // "No answer" is not "nothing changed", and the panel
                        // this mirrors makes the same distinction.
                        <Fact label="Changed" value={context.diff_unavailable} />
                      ) : (
                        <Fact
                          label="Changed"
                          value={`${context.files.length}${context.files_truncated ? '+' : ''} file${
                            context.files.length === 1 ? '' : 's'
                          }, ${context.commits.length}${
                            context.commits_truncated ? '+' : ''
                          } commit${context.commits.length === 1 ? '' : 's'}`}
                        />
                      )}
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        )}
      </div>
    </>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className={styles.fact}>
      <span className={styles.factLabel}>{label}</span>
      <span className={styles.factValue}>{value}</span>
    </span>
  );
}
