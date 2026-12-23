import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { useUiStore } from '../stores/ui';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { toolDisplayName } from '../lib/tool';
import { formatDuration } from '../lib/metrics';
import { describeCost, formatTokens, formatUsd, hasUsage, totalTokens } from '../lib/tokens';
import { notifyError, notifySaved } from '../lib/notifications';
import { copyToClipboard } from '../lib/clipboard';
import { formatError } from '../lib/errors';
import {
  dataExportFilename,
  digestExportRows,
  rowsToCsv,
  rowsToJson,
  trendsExportRows,
  type DataExportRow,
} from '../lib/dataExport';
import {
  countCommits,
  countFiles,
  DIGEST_RANGES,
  DIGEST_VIEWS,
  describeSessions,
  digestExportFilename,
  digestIsEmpty,
  formatRangeLabel,
  lineTotals,
  resolveRange,
  type DigestRangeId,
} from '../lib/digest';
import { trendsAreEmpty, trendsExportFilename } from '../lib/trends';
import BudgetMeter from './BudgetMeter';
import { useBudgetStatus } from '../hooks/useBudgetStatus';
import NoCostBadge from './NoCostBadge';

/** True if any session in `tools` ran on shibacode — the only supported tool
 *  that records no usage on disk, so a $0 for it is silence, not "free". */
function hasShibaCode(tools: readonly string[]): boolean {
  return tools.some((t) => t === 'shibacode');
}
import Trends from './Trends';
import type {
  ActivityTrends,
  BillingMode,
  Digest as DigestData,
  DigestProject,
  RepricedEstimate,
} from '../types';
import styles from './Digest.module.css';

/**
 * The weekly review: what shipped in a date range, what it cost, and what
 * failed — across every project and tool. The backend does the assembly.
 *
 * An OVERLAY over the content area, like `Overview`: never touches
 * `activeTabId` or the selection, so closing it restores the user's exact
 * place with every terminal still mounted.
 */

/**
 * Commits and files shown per project before the list is cut off. A digest
 * is scanned, not read line by line, so the cut is stated rather than
 * silent; the Markdown export carries the full list.
 */
const VISIBLE_ROWS = 8;

export default function Digest() {
  const closeDigest = useUiStore((s) => s.closeDigest);
  const containerRef = useRef<HTMLDivElement>(null);

  const [rangeId, setRangeId] = useState<DigestRangeId>('this-week');
  // In the store, not local state: the entry point picks the view. See
  // `DIGEST_VIEWS`.
  const view = useUiStore((s) => s.digestView);
  const setView = useUiStore((s) => s.setDigestView);
  const [digest, setDigest] = useState<DigestData | null>(null);
  const [trends, setTrends] = useState<ActivityTrends | null>(null);
  const [digestError, setDigestError] = useState<string | null>(null);
  const [trendsError, setTrendsError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const budget = useBudgetStatus();

  // Resolved once per range, not once per fetch, so the two views ask about
  // the same window — two `new Date()` calls in two effects could drift
  // across midnight by a day.
  const range = useMemo(() => resolveRange(rangeId, new Date()), [rangeId]);

  // Steals focus from the still-focused terminal so keystrokes don't leak
  // into that PTY. Same reason as Overview.
  useRestoreFocus();
  useFocusTrap(containerRef);
  useModalDismiss(closeDigest);

  useEffect(() => {
    let cancelled = false;
    setDigest(null);
    setDigestError(null);
    invoke<DigestData>('get_session_digest', {
      since: range.since,
      until: range.until,
    })
      .then((d) => {
        if (!cancelled) setDigest(d);
      })
      .catch((err) => {
        // Shown in place, not as a banner: the overlay covers the screen, so
        // a banner behind an empty panel would explain nothing.
        if (!cancelled) setDigestError(formatError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [range]);

  // Fetched only once charts are asked for: four grouped scans plus one over
  // `session_events` would slow the view most people never leave.
  useEffect(() => {
    if (view !== 'trends') return;
    let cancelled = false;
    setTrends(null);
    setTrendsError(null);
    invoke<ActivityTrends>('get_activity_trends', {
      since: range.since,
      until: range.until,
    })
      .then((t) => {
        if (!cancelled) setTrends(t);
      })
      .catch((err) => {
        if (!cancelled) setTrendsError(formatError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [view, range]);

  const exportDigest = useCallback(async () => {
    if (digest === null) return;
    setExporting(true);
    try {
      const inTrends = view === 'trends';
      const target = await save({
        defaultPath: inTrends
          ? trendsExportFilename(digest.since, digest.until)
          : digestExportFilename(digest.since, digest.until),
        filters: [{ name: 'Markdown', extensions: ['md', 'txt'] }],
      });
      // A cancelled dialog returns null. Not an error, not worth a banner.
      if (target === null) return;
      // The range is re-sent, not the assembled digest.
      const written = inTrends
        ? await invoke<string>('export_trends', {
            path: target,
            since: digest.since,
            until: digest.until,
          })
        : await invoke<string>('export_digest', {
            path: target,
            since: digest.since,
            until: digest.until,
          });
      notifySaved(written);
    } catch (err) {
      notifyError(view === 'trends' ? 'Failed to export trends' : 'Failed to export digest', err);
    } finally {
      setExporting(false);
    }
  }, [digest, view]);

  /**
   * CSV/JSON export of the per-model and per-project tokens/cost tables —
   * both, regardless of which view is open, since they share `range`
   * (the digest's projects and the trends' models describe the same window).
   * Fetches trends on demand rather than requiring the Trends tab be opened
   * first: the model breakdown is a `by_model` field on data already one
   * `invoke` away, not a reason to force a tab switch before exporting.
   */
  const exportData = useCallback(
    async (format: 'csv' | 'json') => {
      if (digest === null) return;
      setExportingData(true);
      try {
        const modelData =
          trends ??
          (await invoke<ActivityTrends>('get_activity_trends', {
            since: range.since,
            until: range.until,
          }));
        const rows: DataExportRow[] = [...trendsExportRows(modelData), ...digestExportRows(digest)];
        const target = await save({
          defaultPath: dataExportFilename(
            view === 'trends' ? 'trends' : 'digest',
            digest.since,
            digest.until,
            format,
          ),
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
        });
        if (target === null) return; // user cancelled
        const contents = format === 'csv' ? rowsToCsv(rows) : rowsToJson(rows);
        await invoke('write_data_export_to_path', { path: target, contents });
        notifySaved(target);
      } catch (err) {
        notifyError(`Failed to export ${format.toUpperCase()}`, err);
      } finally {
        setExportingData(false);
      }
    },
    [digest, trends, view, range],
  );

  // Clipboard is an export destination like any other. Same rendered
  // document and redaction pass as `export_digest`; differs only in naming
  // no path.
  const copyDigest = useCallback(async () => {
    if (digest === null) return;
    try {
      const md =
        view === 'trends'
          ? await invoke<string>('trends_markdown', {
              since: digest.since,
              until: digest.until,
            })
          : await invoke<string>('digest_markdown', {
              since: digest.since,
              until: digest.until,
            });
      copyToClipboard(md);
    } catch (err) {
      notifyError(view === 'trends' ? 'Failed to copy trends' : 'Failed to copy digest', err);
    }
  }, [digest, view]);

  const totals = useMemo(
    () => (digest === null ? null : { commits: countCommits(digest), files: countFiles(digest) }),
    [digest],
  );

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className={styles.overlay}
      role="dialog"
      aria-label="Digest"
      aria-modal="true"
    >
      <div className={styles.header}>
        <span className={styles.title}>Digest</span>
        <span className={styles.subtitle}>
          {digest ? formatRangeLabel(digest.since, digest.until) : 'Loading…'} · Esc to return
        </span>
        <span className={styles.headerActions}>
          <span className={styles.segGroup} role="radiogroup" aria-label="Digest view">
            {DIGEST_VIEWS.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={view === choice.id}
                className={styles.segChoice}
                onClick={() => setView(choice.id)}
              >
                {choice.label}
              </button>
            ))}
          </span>
          <span className={styles.segGroup} role="radiogroup" aria-label="Digest range">
            {DIGEST_RANGES.map((choice) => (
              <button
                key={choice.id}
                type="button"
                role="radio"
                aria-checked={rangeId === choice.id}
                className={styles.segChoice}
                onClick={() => setRangeId(choice.id)}
              >
                {choice.label}
              </button>
            ))}
          </span>
          <button
            type="button"
            className={styles.exportButton}
            onClick={() => void copyDigest()}
            disabled={digest === null || digestIsEmpty(digest)}
          >
            Copy Markdown
          </button>
          <button
            type="button"
            className={styles.exportButton}
            onClick={() => void exportDigest()}
            disabled={digest === null || exporting || digestIsEmpty(digest)}
          >
            {exporting ? 'Exporting…' : 'Export Markdown…'}
          </button>
          <button
            type="button"
            className={styles.exportButton}
            onClick={() => void exportData('csv')}
            disabled={digest === null || exportingData || digestIsEmpty(digest)}
          >
            {exportingData ? 'Exporting…' : 'Export CSV…'}
          </button>
          <button
            type="button"
            className={styles.exportButton}
            onClick={() => void exportData('json')}
            disabled={digest === null || exportingData || digestIsEmpty(digest)}
          >
            {exportingData ? 'Exporting…' : 'Export JSON…'}
          </button>
        </span>
      </div>

      {view === 'trends' ? (
        trendsError !== null ? (
          <div className={styles.empty}>{trendsError}</div>
        ) : trends === null ? (
          <div className={styles.empty}>Assembling…</div>
        ) : trendsAreEmpty(trends) ? (
          <div className={styles.empty}>No sessions ran in this range</div>
        ) : (
          <Trends
            trends={trends}
            hasShibaCode={digest !== null && digest.projects.some((p) => hasShibaCode(p.tools))}
          />
        )
      ) : digestError !== null ? (
        <div className={styles.empty}>{digestError}</div>
      ) : digest === null ? (
        <div className={styles.empty}>Assembling…</div>
      ) : digestIsEmpty(digest) ? (
        <div className={styles.empty}>No sessions ran in this range</div>
      ) : (
        <div className={styles.scroll}>
          <DigestTotals digest={digest} commits={totals?.commits ?? 0} files={totals?.files ?? 0} />
          {/* The ceilings, beside the spend they bound. Its own windows, not
              the digest's — a "this week" digest against a *daily* ceiling
              would compare two different questions. */}
          {budget && (budget.daily || budget.monthly) && (
            <div className={styles.budgets} role="group" aria-label="Budgets">
              {budget.daily && <BudgetMeter meter={budget.daily} window="daily" />}
              {budget.monthly && <BudgetMeter meter={budget.monthly} window="monthly" />}
            </div>
          )}
          <ModelAdvisor digest={digest} />
          <div className={styles.projects} role="list" aria-label="Projects">
            {digest.projects.map((project) => (
              <ProjectCard
                key={project.project_id}
                project={project}
                billingMode={digest.billing_mode}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The headline row: everything, summed. */
function DigestTotals({
  digest,
  commits,
  files,
}: {
  digest: DigestData;
  commits: number;
  files: number;
}) {
  const cost = describeCost(digest.cost, digest.billing_mode);
  const hasShiba = digest.projects.some((p) => hasShibaCode(p.tools));
  return (
    <div className={styles.totals} role="group" aria-label="Totals">
      <Stat label="Sessions" value={String(digest.sessions)} />
      {digest.crashed > 0 && <Stat label="Crashed" value={String(digest.crashed)} alert />}
      <Stat label="Time in session" value={formatDuration(digest.total_duration_secs)} />
      <Stat label="Commits" value={String(commits)} />
      <Stat label="Files changed" value={String(files)} />
      {hasUsage(digest.usage) && (
        <Stat label="Tokens" value={formatTokens(totalTokens(digest.usage))} />
      )}
      {cost && <Stat label={cost.label} value={cost.value} hint={cost.caveat ?? undefined} />}
      {hasShiba && <NoCostBadge tool="shibacode" />}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  alert,
}: {
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div className={styles.stat} title={hint}>
      <span className={styles.statValue} data-alert={alert || undefined}>
        {value}
      </span>
      <span className={styles.statLabel}>{label}</span>
    </div>
  );
}

/**
 * A saving worth nudging about: at least this fraction of the current spend.
 * Below it the delta is a rounding artefact and a nudge would be noise.
 */
const ADVISOR_NUDGE_FRACTION = 0.25;

/**
 * "What would this range's tokens have cost on another model?" — per project.
 *
 * Advice, not a claim. It reprices the *same tokens* at another model's rates
 * (`reprice_window`, the same pooling `WhatIfReprice` uses in Trends), which
 * says nothing about whether that model would have needed the same number of
 * turns to do the same work. Every line says so.
 */
function ModelAdvisor({ digest }: { digest: DigestData }) {
  const [options, setOptions] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const [results, setResults] = useState<Record<number, RepricedEstimate | null>>({});

  useEffect(() => {
    let cancelled = false;
    invoke<string[]>('list_priced_models')
      .then((list) => {
        if (!cancelled) setOptions(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setOptions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!target) {
      setResults({});
      return;
    }
    let cancelled = false;
    // One reprice per project, each over that project's own model split — a
    // project that ran two models is priced per model, never averaged.
    const projects = digest.projects.filter((p) => p.by_model.length > 0);
    void Promise.all(
      projects.map((p) =>
        invoke<RepricedEstimate | null>('reprice_window', {
          byModel: p.by_model,
          targetModel: target,
        })
          .then((est) => [p.project_id, est] as const)
          .catch(() => [p.project_id, null] as const),
      ),
    ).then((entries) => {
      if (!cancelled) setResults(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [digest, target]);

  if (options.length === 0) return null;

  const rows = digest.projects
    .map((project) => ({ project, est: results[project.project_id] }))
    .filter((r): r is { project: DigestProject; est: RepricedEstimate } => r.est != null);

  return (
    <div className={styles.budgets} role="group" aria-label="Model switch advisor">
      <label className={styles.note} htmlFor="advisor-model">
        Same tokens on…{' '}
        <select id="advisor-model" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">choose a model</option>
          {options.map((model) => (
            <option key={model} value={model}>
              {model}
            </option>
          ))}
        </select>
      </label>
      {target && (
        <span className={styles.note}>
          An estimate of these same tokens at another model&apos;s rates — not of the same work.
        </span>
      )}
      {target &&
        rows.map(({ project, est }) => (
          <span key={project.project_id} className={styles.note}>
            {project.name}: {describeAdvisor(est, target)}
          </span>
        ))}
      {target && rows.length === 0 && (
        <span className={styles.note}>No priced tokens to reprice in this range.</span>
      )}
    </div>
  );
}

/** One project's advisor line, with a nudge when the saving clears the threshold. */
function describeAdvisor(est: RepricedEstimate, target: string): string {
  const delta = est.delta_usd;
  const sign = delta < 0 ? '−' : delta > 0 ? '+' : '±';
  const base = `on ${target}, these tokens ~${formatUsd(est.reprice_usd)} (${sign}${formatUsd(
    Math.abs(delta),
  )} vs ~${formatUsd(est.current_usd)})`;
  const saves =
    delta < 0 && Math.abs(delta) >= ADVISOR_NUDGE_FRACTION * Math.max(est.current_usd, 0);
  return saves ? `${base} — switching could save about that much` : base;
}

/**
 * One project's row: its sessions, its spend, and what landed in its worktree.
 *
 * `billingMode` is passed down, not read from the store: the digest is a
 * snapshot, and a setting changed while it's open must not relabel half of it.
 */
function ProjectCard({
  project,
  billingMode,
}: {
  project: DigestProject;
  billingMode: BillingMode;
}) {
  const cost = describeCost(project.cost, billingMode);
  const lines = lineTotals(project.files);
  const commits = project.commits.slice(0, VISIBLE_ROWS);
  const files = project.files.slice(0, VISIBLE_ROWS);

  return (
    <section className={styles.card} role="listitem" aria-label={project.name}>
      <div className={styles.cardHeader}>
        <span className={styles.projectName}>{project.name}</span>
        <span className={styles.projectMeta}>
          {describeSessions(project)} · {formatDuration(project.total_duration_secs)}
        </span>
      </div>

      <div className={styles.cardMeta}>
        {project.tools.length > 0 && (
          <span className={styles.tools}>{project.tools.map(toolDisplayName).join(', ')}</span>
        )}
        {hasUsage(project.usage) && (
          <span className={styles.tokens}>{formatTokens(totalTokens(project.usage))} tokens</span>
        )}
        {cost && (
          <span className={styles.cost} title={cost.caveat ?? undefined}>
            {cost.value}
            {cost.caveat && <span className={styles.caveatMark}> *</span>}
          </span>
        )}
        {hasShibaCode(project.tools) && <NoCostBadge tool="shibacode" />}
      </div>

      {!project.is_repo ? (
        <div className={styles.note}>Not a git worktree — no commit history for this range.</div>
      ) : (
        <div className={styles.columns}>
          <div className={styles.column}>
            <div className={styles.columnHeading}>
              Commits ({project.commits.length}
              {project.commits_truncated ? '+' : ''})
            </div>
            {commits.length === 0 ? (
              <div className={styles.note}>Nothing landed in this range.</div>
            ) : (
              <ul className={styles.list}>
                {commits.map((c) => (
                  <li key={c.sha} className={styles.listRow}>
                    <code className={styles.sha}>{c.short_sha}</code>
                    <span className={styles.subject}>{c.subject}</span>
                  </li>
                ))}
              </ul>
            )}
            {project.commits.length > commits.length && (
              <div className={styles.more}>
                +{project.commits.length - commits.length} more — export for the full list
              </div>
            )}
          </div>

          <div className={styles.column}>
            <div className={styles.columnHeading}>
              Files ({project.files.length}
              {project.files_truncated ? '+' : ''})
              {lines && (
                <span className={styles.lineTotals}>
                  {' '}
                  +{lines.added} −{lines.removed}
                </span>
              )}
            </div>
            {files.length === 0 ? (
              <div className={styles.note}>No files changed in this range.</div>
            ) : (
              <ul className={styles.list}>
                {files.map((f) => (
                  <li key={f.path} className={styles.listRow}>
                    <span className={styles.path}>{f.path}</span>
                    <span className={styles.churn}>
                      {/* A binary file has no line counts, and "+0 −0" would
                          claim it was untouched. */}
                      {f.insertions === null || f.deletions === null
                        ? 'binary'
                        : `+${f.insertions} −${f.deletions}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {project.files.length > files.length && (
              <div className={styles.more}>
                +{project.files.length - files.length} more — export for the full list
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
