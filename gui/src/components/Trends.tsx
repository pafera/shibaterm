import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { formatDuration, scaleBars, scaleBarsTo } from '../lib/metrics';
import { useDomainStore } from '../stores/domain';
import { formatError } from '../lib/errors';
import {
  describeCacheSavings,
  describeCost,
  describeReprice,
  formatTokens,
  formatUsd,
  hasUsage,
  totalTokens,
} from '../lib/tokens';
import {
  axisTickIndices,
  describeAutoAcceptOutcomes,
  describeFailureRate,
  describeFirstResponse,
  formatDayLabel,
  projectWeekSeries,
  sharedPeak,
  topProjects,
  weekColumns,
} from '../lib/trends';
import NoCostBadge from './NoCostBadge';
import type {
  ActivityTrends,
  BranchCost,
  ModelUsage,
  ProjectOutcome,
  ProjectWeekUsage,
  RepricedEstimate,
} from '../types';
import styles from './Trends.module.css';

/**
 * The charts half of the digest: not what happened in this window, but *when
 * inside it* and how that's changing. Re-groups rows the app already stored
 * (the digest's `sessions` sums, the `session_events` timeline) — nothing new
 * is captured.
 *
 * Sessions per day is bars over time. Spend per project per week is drawn as
 * **small multiples on one shared scale**, not a stacked bar (a project's
 * colour would depend on who else is in the window) and not independently
 * scaled rows (every project would look equally expensive). Tokens by model
 * has no time axis, so it's a sorted bar list.
 *
 * Cost carries `unpriced_sessions` (price table covers only published rates); first-response
 * carries `unmeasured_sessions` (only tools with authoritative state record the transitions
 * it's measured from) — both load-bearing since a trends panel reads as a summary of
 * everything, so an omission has no missing row to flag it.
 */

/** Tallest a day bar draws, in px. */
const DAY_CHART_HEIGHT = 56;
/** Tallest a small-multiple week bar draws. Short (a sparkline read against
 *  neighbours, not a chart on its own) but not so short the height
 *  differences become illegible. */
const WEEK_ROW_HEIGHT = 30;
/** Most day labels an axis renders before it becomes a grey smear. */
const MAX_DAY_TICKS = 7;
/** Projects drawn as small multiples; the remainder is stated, never dropped
 *  silently. */
const MAX_PROJECT_ROWS = 6;
/** Models listed before the tail is summarised the same way. */
const MAX_MODEL_ROWS = 8;
/** Branches drawn as rows; the remainder is stated, never dropped silently —
 *  same reasoning as {@link MAX_PROJECT_ROWS}. */
const MAX_BRANCH_ROWS = 6;

export default function Trends({
  trends,
  hasShibaCode = false,
}: {
  trends: ActivityTrends;
  /** True when any session in scope was on shibacode — the "no cost data" tool. */
  hasShibaCode?: boolean;
}) {
  return (
    <div className={styles.scroll}>
      <Headline trends={trends} hasShibaCode={hasShibaCode} />
      <SessionsPerDay trends={trends} />
      <CacheEfficiency trends={trends} />
      <WaitingVsWorking trends={trends} />
      <SpendPerProject trends={trends} />
      <SpendPerBranch trends={trends} />
      <CostPerOutcome trends={trends} />
      <TokensByModel trends={trends} />
      <AgentToolMix trends={trends} />
    </div>
  );
}

/**
 * The totals, repeated from the digest on purpose: same rows, same pricing
 * pass, so the two views can't disagree.
 */
function Headline({ trends, hasShibaCode }: { trends: ActivityTrends; hasShibaCode: boolean }) {
  // Live, for the same reason `SessionMetrics` reads it live.
  const billingMode = useDomainStore((s) => s.billing.billing_mode);
  const cost = describeCost(trends.cost, billingMode);
  const response = describeFirstResponse(trends.first_response);
  const failureRate = describeFailureRate(trends.failures?.overall);
  const autoAccept = describeAutoAcceptOutcomes(trends.failures?.auto_accept);
  return (
    <div className={styles.totals} role="group" aria-label="Totals">
      <Stat label="Sessions" value={String(trends.sessions)} />
      {hasUsage(trends.usage) && (
        <Stat label="Tokens" value={formatTokens(totalTokens(trends.usage))} />
      )}
      {cost && <Stat label={cost.label} value={cost.value} hint={cost.caveat ?? undefined} />}
      {hasShibaCode && <NoCostBadge tool="shibacode" />}
      {response && (
        <Stat
          label="First response"
          value={response.value}
          hint={response.caveat ?? undefined}
          caveat={response.caveat}
        />
      )}
      {failureRate && (
        <Stat
          label="Failure rate"
          value={failureRate.value}
          hint={failureRate.caveat ?? undefined}
          caveat={failureRate.caveat}
        />
      )}
      {autoAccept && <Stat label="Auto-accept sessions" value={autoAccept} />}
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
  caveat,
}: {
  label: string;
  value: string;
  hint?: string;
  caveat?: string | null;
}) {
  return (
    <div className={styles.stat} title={hint}>
      <span className={styles.statValue}>{value}</span>
      <span className={styles.statLabel}>{label}</span>
      {caveat && <span className={styles.statCaveat}>{caveat}</span>}
    </div>
  );
}

function Section({
  title,
  caption,
  children,
}: {
  title: string;
  caption: string;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.card} aria-label={title}>
      <div className={styles.cardHeader}>
        <span className={styles.cardTitle}>{title}</span>
        <span className={styles.cardCaption}>{caption}</span>
      </div>
      <div className={styles.cardBody}>{children}</div>
    </section>
  );
}

/** Magnitude over time, one bar per local day, contiguous including quiet days. */
function SessionsPerDay({ trends }: { trends: ActivityTrends }) {
  const days = trends.by_day;
  const heights = useMemo(
    () =>
      scaleBars(
        days.map((d) => d.sessions),
        DAY_CHART_HEIGHT,
      ),
    [days],
  );
  const peak = days.reduce((acc, d) => Math.max(acc, d.sessions), 0);
  const crashed = days.reduce((acc, d) => acc + d.crashed, 0);
  const ticks = useMemo(() => axisTickIndices(days.length, MAX_DAY_TICKS), [days.length]);

  return (
    <Section
      title="Sessions per day"
      caption={
        crashed > 0
          ? `busiest day: ${peak} · ${crashed} crashed in this window`
          : `busiest day: ${peak}`
      }
    >
      <div
        className={styles.dayBars}
        style={{ height: DAY_CHART_HEIGHT }}
        role="img"
        aria-label={days
          .map(
            (d) =>
              `${formatDayLabel(d.day)}: ${d.sessions}${d.crashed > 0 ? `, ${d.crashed} crashed` : ''}`,
          )
          .join(', ')}
      >
        {days.map((day, i) => (
          <div
            key={day.day}
            className={styles.bar}
            data-empty={day.sessions === 0 || undefined}
            // A quiet day still draws a 1px rule so the axis reads as a
            // timeline, not missing data.
            style={{ height: Math.max(1, heights[i]) }}
            // Crashes tint the bar rather than get their own chart: a crash
            // count is only readable against the session count beside it.
            data-crashed={day.crashed > 0 || undefined}
            title={`${formatDayLabel(day.day)} — ${day.sessions} session${
              day.sessions === 1 ? '' : 's'
            }${day.crashed > 0 ? `, ${day.crashed} crashed` : ''}${
              hasUsage(day.usage) ? `, ${formatTokens(totalTokens(day.usage))} tokens` : ''
            }`}
          />
        ))}
      </div>
      <div className={styles.dayAxis} aria-hidden="true">
        {ticks.map((i) => (
          <span
            key={days[i].day}
            className={styles.tick}
            // Placed along the axis, not given a slot per day: at ninety days
            // a slot is one pixel and the label would overlap or clip.
            style={{ left: `${days.length === 1 ? 0 : (i / (days.length - 1)) * 100}%` }}
            data-anchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}
          >
            {formatDayLabel(days[i].day)}
          </span>
        ))}
      </div>
    </Section>
  );
}

/**
 * Share of input served from cache, one bar per local day.
 *
 * A drop here is the most common hidden cost regression: a prompt change that
 * busts the cache costs nothing visible per request and everything over a
 * window, and the window's own average would smooth the break away. So the
 * rate gets a per-day scale rather than sharing the session bars'.
 */
function CacheEfficiency({ trends }: { trends: ActivityTrends }) {
  const days = trends.by_day;
  const heights = useMemo(
    () =>
      scaleBars(
        days.map((d) => (d.cache_hit_rate ?? 0) * 100),
        DAY_CHART_HEIGHT,
      ),
    [days],
  );
  const measured = days.filter((d) => d.cache_hit_rate !== null);
  const average =
    measured.length === 0
      ? null
      : measured.reduce((acc, d) => acc + (d.cache_hit_rate ?? 0), 0) / measured.length;
  const saved = days.reduce((acc, d) => acc + (d.cache_savings_usd ?? 0), 0);
  const ticks = useMemo(() => axisTickIndices(days.length, MAX_DAY_TICKS), [days.length]);

  return (
    <Section
      title="Cache efficiency"
      caption={
        average === null
          ? 'no input tokens banked in this window'
          : `${Math.round(average * 100)}% of input from cache · $${saved.toFixed(2)} saved`
      }
    >
      <div
        className={styles.dayBars}
        style={{ height: DAY_CHART_HEIGHT }}
        role="img"
        aria-label={days
          .map(
            (d) =>
              `${formatDayLabel(d.day)}: ${
                d.cache_hit_rate === null
                  ? 'no input'
                  : `${Math.round(d.cache_hit_rate * 100)}% cached`
              }`,
          )
          .join(', ')}
      >
        {days.map((day, i) => (
          <div
            key={day.day}
            className={styles.bar}
            // A day with no input at all draws the same 1px rule a quiet day
            // gets: "nothing to measure" is not "0% cached".
            data-empty={day.cache_hit_rate === null || undefined}
            style={{ height: Math.max(1, heights[i]) }}
            title={`${formatDayLabel(day.day)} — ${
              day.cache_hit_rate === null
                ? 'no input tokens'
                : `${Math.round(day.cache_hit_rate * 100)}% cached`
            }${
              day.cache_savings_usd === null ? '' : `, $${day.cache_savings_usd.toFixed(2)} saved`
            }`}
          />
        ))}
      </div>
      <div className={styles.dayAxis} aria-hidden="true">
        {ticks.map((i) => (
          <span
            key={days[i].day}
            className={styles.tick}
            style={{ left: `${days.length === 1 ? 0 : (i / (days.length - 1)) * 100}%` }}
            data-anchor={i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle'}
          >
            {formatDayLabel(days[i].day)}
          </span>
        ))}
      </div>
    </Section>
  );
}

/**
 * Spend by project by week, as small multiples on one shared scale.
 *
 * Falls back to session counts when the price table accounts for nothing in
 * the window, and says which it's drawing — silently switching measures (or
 * a flat row of zeros) would read as "these projects cost nothing".
 */
function SpendPerProject({ trends }: { trends: ActivityTrends }) {
  const priced = trends.cost.usd > 0;
  const value = priced ? (c: ProjectWeekUsage) => c.cost.usd : (c: ProjectWeekUsage) => c.sessions;

  const { columns, shown, hidden, peak } = useMemo(() => {
    const columns = weekColumns(trends.by_project_week);
    const rows = projectWeekSeries(trends.by_project_week, columns);
    const { shown, hidden } = topProjects(rows, MAX_PROJECT_ROWS);
    return { columns, shown, hidden, peak: sharedPeak(shown, value) };
    // `value` is derived from `priced`, which is derived from `trends`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trends]);

  if (shown.length === 0) return null;

  const measure = priced ? 'spend' : 'sessions';
  const span =
    columns.length === 0
      ? ''
      : `${formatDayLabel(columns[0])} → ${formatDayLabel(columns[columns.length - 1])}`;

  return (
    <Section
      title={`Weekly ${measure} by project`}
      caption={
        `${span} · one shared scale` +
        (priced ? '' : ' · no session in this window had a priced model')
      }
    >
      <div className={styles.rows}>
        {shown.map((row) => {
          const heights = scaleBarsTo(row.cells.map(value), peak, WEEK_ROW_HEIGHT);
          const total = priced
            ? describeCost({
                usd: row.totalUsd,
                unpriced_sessions: 0,
                unmeasured_sessions: 0,
                long_context_sessions: 0,
              })?.value
            : `${row.totalSessions} session${row.totalSessions === 1 ? '' : 's'}`;
          return (
            <div key={row.projectId} className={styles.projectRow}>
              <span className={styles.projectName} title={row.name}>
                {row.name}
              </span>
              <div
                className={styles.weekBars}
                style={{ height: WEEK_ROW_HEIGHT }}
                role="img"
                aria-label={`${row.name}: ${row.cells
                  .map((c) => `${formatDayLabel(c.week_start)} ${describeCell(c, priced)}`)
                  .join(', ')}`}
              >
                {row.cells.map((cell, i) => (
                  <div
                    key={cell.week_start}
                    className={styles.bar}
                    data-empty={value(cell) <= 0 || undefined}
                    style={{ height: Math.max(1, heights[i]) }}
                    title={`${row.name} · week of ${formatDayLabel(cell.week_start)} — ${describeCell(
                      cell,
                      priced,
                    )}`}
                  />
                ))}
              </div>
              <span className={styles.projectTotal}>{total ?? '—'}</span>
            </div>
          );
        })}
      </div>
      {hidden > 0 && (
        <div className={styles.note}>
          {hidden} more project{hidden === 1 ? '' : 's'} not shown — the busiest {MAX_PROJECT_ROWS}{' '}
          are drawn.
        </div>
      )}
    </Section>
  );
}

function describeCell(cell: ProjectWeekUsage, priced: boolean): string {
  const sessions = `${cell.sessions} session${cell.sessions === 1 ? '' : 's'}`;
  if (!priced) return sessions;
  const cost = describeCost({ ...cell.cost, unpriced_sessions: 0 });
  return `${cost?.value ?? '—'}, ${sessions}`;
}

/**
 * Spend per git branch across the window — one row per branch, ranked by spend (session count
 * when unpriced), same small-multiples row shape {@link SpendPerProject} uses without a
 * per-week axis: a branch aggregate has no week series, only a total. The row's own figure is
 * always "avg $X/session", never "per commit".
 */
function SpendPerBranch({ trends }: { trends: ActivityTrends }) {
  const branches = trends.by_branch;
  if (branches.length === 0) return null;

  const priced = trends.cost.usd > 0;
  const shown = branches.slice(0, MAX_BRANCH_ROWS);
  const hidden = branches.length - shown.length;
  const value = priced ? (b: BranchCost) => b.cost.usd : (b: BranchCost) => b.sessions;
  const widths = scaleBars(shown.map(value), 100);

  return (
    <Section
      title="Spend per branch"
      caption={
        `${branches.length} branch${branches.length === 1 ? '' : 'es'} in this window` +
        (priced ? '' : ' · no session in this window had a priced model')
      }
    >
      <div className={styles.rows}>
        {shown.map((branch, i) => (
          <div key={branch.branch} className={styles.projectRow}>
            <span className={styles.projectName} title={branch.branch}>
              {branch.branch}
            </span>
            <div className={styles.modelTrack}>
              <div
                className={styles.modelBar}
                style={{ width: `${widths[i]}%` }}
                title={`${branch.branch} — ${describeBranchTotal(branch, priced)}`}
              />
            </div>
            <span className={styles.projectTotal}>{describeBranchTotal(branch, priced)}</span>
          </div>
        ))}
      </div>
      {hidden > 0 && (
        <div className={styles.note}>
          {hidden} more branch{hidden === 1 ? '' : 'es'} not shown — the busiest {MAX_BRANCH_ROWS}{' '}
          are drawn.
        </div>
      )}
    </Section>
  );
}

function describeBranchTotal(branch: BranchCost, priced: boolean): string {
  const sessions = `${branch.sessions} session${branch.sessions === 1 ? '' : 's'}`;
  if (!priced || branch.sessions === 0) return sessions;
  return `avg ${formatUsd(branch.cost.usd / branch.sessions)}/session`;
}

/**
 * Spend against what each project shipped: `$/commit` and tokens per changed
 * line. Both ratios are `null` until there are enough data points to average
 * over — this panel shows the counts and says the ratio needs more, rather
 * than printing a number built on one or two commits that reads as a
 * measurement.
 */
function CostPerOutcome({ trends }: { trends: ActivityTrends }) {
  const rows = trends.by_project_outcome;
  if (rows.length === 0) return null;

  const anyRatio = rows.some(
    (r) => r.usd_per_commit !== null || r.tokens_per_changed_line !== null,
  );

  return (
    <Section
      title="Cost per outcome"
      caption={
        anyRatio
          ? 'spend against commits and changed lines in this window'
          : 'too few commits in this window to average'
      }
    >
      <div className={styles.rows}>
        {rows.map((row) => (
          <div key={row.project_id} className={styles.projectRow}>
            <span className={styles.projectName} title={row.name}>
              {row.name}
            </span>
            <span className={styles.projectTotal}>{describeOutcome(row)}</span>
          </div>
        ))}
      </div>
      <div className={styles.note}>
        Nothing here attributes a token to a commit — a ratio is a window average, not a per-commit
        measurement.
      </div>
    </Section>
  );
}

/** The counts, or the ratio when there is enough of a basis for one. */
function describeOutcome(row: ProjectOutcome): string {
  if (row.commits === 0 && row.changed_lines === 0) {
    return 'no commits or changed files recorded in this window';
  }
  const parts: string[] = [];
  parts.push(
    row.usd_per_commit !== null
      ? `${formatUsd(row.usd_per_commit)}/commit`
      : `${row.commits} commit${row.commits === 1 ? '' : 's'} — too few to average`,
  );
  if (row.tokens_per_changed_line !== null) {
    parts.push(`${formatTokens(Math.round(row.tokens_per_changed_line))} tokens/line`);
  } else if (row.changed_lines > 0) {
    const lines = `${row.changed_lines} line${row.changed_lines === 1 ? '' : 's'}${
      row.files_truncated ? ' (truncated)' : ''
    }`;
    parts.push(`${lines} — too few to average`);
  }
  return parts.join(' · ');
}

/**
 * Where the window's time actually went. Waiting-vs-working is the one number
 * that says whether the app's unattended tooling (prompt queue,
 * notifications) is earning its keep — nothing else shows it.
 *
 * A single stacked bar, not a series over time: a composition of one whole,
 * compared segment-to-segment, not day-to-day. Terminal states (ended,
 * crashed) are dropped — they're the *absence* of time in a session, and
 * including them would make short sessions look like idle time.
 */
function WaitingVsWorking({ trends }: { trends: ActivityTrends }) {
  const states = trends.by_state.filter((s) => TIMED_STATES.has(s.state) && s.seconds > 0);
  const total = states.reduce((acc, s) => acc + s.seconds, 0);
  if (total === 0) return null;

  return (
    <Section
      title="Where the time went"
      caption={`${formatDuration(total)} across ${trends.sessions} session${
        trends.sessions === 1 ? '' : 's'
      }`}
    >
      <div
        className={styles.stateBar}
        role="img"
        aria-label={states.map((s) => `${s.state}: ${formatDuration(s.seconds)}`).join(', ')}
      >
        {states.map((s) => (
          <div
            key={s.state}
            className={styles.stateSegment}
            data-state={s.state}
            style={{ flexGrow: s.seconds }}
            title={`${s.state} — ${formatDuration(s.seconds)} (${Math.round(
              (s.seconds / total) * 100,
            )}%)`}
          />
        ))}
      </div>
      <div className={styles.stateLegend} aria-hidden="true">
        {states.map((s) => (
          <span key={s.state} className={styles.stateKey}>
            <span className={styles.stateSwatch} data-state={s.state} />
            {s.state} {Math.round((s.seconds / total) * 100)}%
          </span>
        ))}
      </div>
    </Section>
  );
}

/**
 * What the agents reached for. Only record of this anywhere: an MCP tool call
 * leaves no terminal trace beyond what the tool prints, so the conversation
 * index is the sole source.
 */
function AgentToolMix({ trends }: { trends: ActivityTrends }) {
  const tools = trends.by_agent_tool;
  // Absent, not an empty chart: index builds in the background, so "nothing
  // yet" and "no tools called" are different facts, neither worth zeros.
  if (tools.length === 0) return null;

  const counts = tools.map((t) => t.calls);
  const widths = scaleBars(counts, 100);
  const total = counts.reduce((acc, n) => acc + n, 0);

  return (
    <Section title="Tools called" caption={`${total} call${total === 1 ? '' : 's'} in this window`}>
      <div className={styles.rows}>
        {tools.map((tool, i) => (
          <div key={tool.name} className={styles.modelRow}>
            <span className={styles.modelName} title={tool.name}>
              {tool.name}
            </span>
            <div className={styles.modelTrack}>
              <div
                className={styles.modelBar}
                style={{ width: `${widths[i]}%` }}
                title={`${tool.name} — ${tool.calls} call${tool.calls === 1 ? '' : 's'}`}
              />
            </div>
            <span className={styles.modelValue}>{tool.calls}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

/** States representing time a session *spent*, not the instant it stopped —
 *  `ended`/`crashed` are transitions to nowhere. */
const TIMED_STATES = new Set(['active', 'waiting']);

/** Magnitude by identity, no time in it: a sorted bar list, largest first. */
function TokensByModel({ trends }: { trends: ActivityTrends }) {
  const models = trends.by_model.slice(0, MAX_MODEL_ROWS);
  const hidden = trends.by_model.length - models.length;
  if (models.length === 0) return null;

  const totals = models.map((m) => totalTokens(m.usage));
  const widths = scaleBars(totals, 100);

  return (
    <Section
      title="Tokens by model"
      caption={`${trends.by_model.length} model${trends.by_model.length === 1 ? '' : 's'} in this window`}
    >
      <div className={styles.rows}>
        {models.map((model, i) => {
          // An unpriced model reports tokens, no money; the dash is the whole
          // cell — `describeCost`'s "no priced sessions" phrasing is written
          // for a totals line, and repeated down a column reads as an error.
          // Survives as the cell's tooltip.
          const priced = model.cost.usd > 0;
          const cost = describeCost(model.cost);
          const cacheSavings = describeCacheSavings(model);
          return (
            <div key={model.model ?? '(unknown)'} className={styles.modelEntry}>
              <div className={styles.modelRow}>
                <span className={styles.modelName} title={model.model ?? undefined}>
                  {model.model ?? 'model not reported'}
                </span>
                <div className={styles.modelTrack}>
                  <div
                    className={styles.modelBar}
                    style={{ width: `${widths[i]}%` }}
                    title={`${model.model ?? 'model not reported'} — ${formatTokens(
                      totals[i],
                    )} tokens across ${model.sessions} session${model.sessions === 1 ? '' : 's'}`}
                  />
                </div>
                <span className={styles.modelValue}>{formatTokens(totals[i])}</span>
                <span className={styles.modelCost} title={cost?.caveat ?? undefined}>
                  {priced ? cost?.value : '—'}
                </span>
              </div>
              {cacheSavings && (
                <div
                  className={styles.cacheLine}
                  data-negative={cacheSavings.negative || undefined}
                >
                  {cacheSavings.hitRate} cache hit rate
                  {cacheSavings.savings
                    ? ` · ${cacheSavings.savings}`
                    : ' · $ unavailable (model unpriced)'}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {hidden > 0 && (
        <div className={styles.note}>
          {hidden} more model{hidden === 1 ? '' : 's'} not shown.
        </div>
      )}
      {trends.cost.unmeasured_sessions > 0 && (
        <div className={styles.note}>
          {trends.cost.unmeasured_sessions} session
          {trends.cost.unmeasured_sessions === 1 ? '' : 's'} ran on a tool that reports no usage, so
          they are in the session counts and in none of the token figures.
        </div>
      )}
      <WhatIfReprice
        models={trends.by_model.map((m) => ({
          model: m.model,
          sessions: m.sessions,
          usage: m.usage,
        }))}
      />
    </Section>
  );
}

/**
 * "What if every token in this window had run on a different model?" Reuses the window's own
 * `by_model` breakdown already loaded above — no second fetch — and asks the backend to pool
 * it and price it at the chosen model.
 */
function WhatIfReprice({ models }: { models: ModelUsage[] }) {
  const [options, setOptions] = useState<string[]>([]);
  const [target, setTarget] = useState('');
  const [result, setResult] = useState<RepricedEstimate | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<string[]>('list_priced_models')
      .then((list) => {
        if (!cancelled) setOptions(list);
      })
      .catch((e) => {
        if (!cancelled) setError(formatError(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!target) {
      setResult(null);
      return;
    }
    let cancelled = false;
    invoke<RepricedEstimate | null>('reprice_window', { byModel: models, targetModel: target })
      .then((estimate) => {
        if (!cancelled) {
          setResult(estimate);
          setError(null);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(formatError(e));
      });
    return () => {
      cancelled = true;
    };
  }, [models, target]);

  if (options.length === 0) return null;

  return (
    <div className={styles.repriceControl}>
      <label className={styles.repriceLabel} htmlFor="reprice-target">
        What if this window ran on…
      </label>
      <select
        id="reprice-target"
        aria-label="What if this window ran on…"
        value={target}
        onChange={(e) => setTarget(e.target.value)}
      >
        <option value="">Choose a model…</option>
        {options.map((model) => (
          <option key={model} value={model}>
            {model}
          </option>
        ))}
      </select>
      {error && <span className={styles.repriceResult}>{error}</span>}
      {!error && result && (
        <span className={styles.repriceResult}>{describeReprice(result, target)}</span>
      )}
      {!error && target && !result && (
        <span className={styles.repriceResult}>no priced sessions in this window</span>
      )}
    </div>
  );
}
