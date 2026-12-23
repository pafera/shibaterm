import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { toolDisplayName } from '../lib/tool';
import { displayStatus, explainStatus, statusLabel } from '../lib/sessionStatus';
import {
  formatDuration,
  formatOptionalDuration,
  formatWeekLabel,
  metricsAreEmpty,
  sessionElapsedSecs,
  stateDurationsWithCurrent,
  weekBarHeights,
} from '../lib/metrics';
import {
  describeCost,
  formatTokens,
  hasUsage,
  sessionUsage,
  sharePercent,
  totalTokens,
} from '../lib/tokens';
import { formatError } from '../lib/errors';
import type { Session, SessionMetrics as Metrics } from '../types';
import styles from './SessionMetrics.module.css';
import ErrorText from './ErrorText';
import NoCostBadge from './NoCostBadge';
import Placeholder from './Placeholder';

/**
 * Session statistics for the detail panel. Aggregates come from the `sessions` table plus
 * `stateEnteredAt` stamps.
 *
 * Tokens/cost come from the monitor's per-tool session-log columns and carry one rule duration
 * numbers don't: an all-zero total means "nothing was recorded", not "free" — bare shells and
 * pre-accounting sessions report the same zeros as a session with no API calls, so the block
 * is omitted rather than shown as a confident zero.
 */

const CHART_HEIGHT = 34;
// How often live-duration readouts advance. A 1s tick would re-render sixty
// times a minute to redraw the same "12m".
const TICK_MS = 5000;

/** `Date.now()` that advances while `enabled`, and stops dead when it isn't. */
function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className={styles.row}>
      <span className={styles.rowLabel}>{label}</span>
      <span className={styles.rowValue}>{value}</span>
    </div>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <div className={styles.heading}>{children}</div>;
}

/**
 * Facts about one session: how long it ran, how it ended, and how its time
 * split between working and waiting on the user.
 */
export function SessionStats({ session }: { session: Session }) {
  const isLive = session.status === 'active' || session.status === 'waiting';
  const now = useNow(isLive);
  // useShallow: the selector builds a fresh object each call, which without
  // it fails zustand's reference check and re-renders on unrelated mutations.
  const { durations, enteredAt, stuckSince, activity } = useDomainStore(
    useShallow((s) => ({
      durations: s.stateDurations[session.id],
      enteredAt: s.stateEnteredAt[session.id],
      stuckSince: s.stuckSince[session.id],
      activity: s.activityBySession[session.id],
    })),
  );

  const elapsed = sessionElapsedSecs(session, now);
  // The in-progress interval is folded in here, not banked in the store: the
  // store only learns an interval's length when it *ends*.
  const split = stateDurationsWithCurrent(
    durations,
    isLive ? session.status : undefined,
    enteredAt,
    now,
  );
  const activeMs = split.active ?? 0;
  const waitingMs = split.waiting ?? 0;
  const hasSplit = activeMs + waitingMs > 0;
  const status = statusLabel(displayStatus(session));
  const why = explainStatus(session, activity, stuckSince, now);

  return (
    <div className={styles.group} role="group" aria-label="Session metrics">
      <SectionHeading>Metrics</SectionHeading>
      <Row label="Status" value={why ? `${status} — ${why}` : status} />
      <Row
        label={isLive ? 'Running for' : 'Ran for'}
        value={elapsed === null ? '—' : formatDuration(elapsed)}
      />
      {session.exit_code !== null && <Row label="Exit code" value={session.exit_code} />}
      {hasSplit && (
        <>
          <Row
            label="Working"
            value={`${formatDuration(activeMs / 1000)} · ${Math.round(
              (activeMs / (activeMs + waitingMs)) * 100,
            )}%`}
          />
          <Row label="Waiting on you" value={formatDuration(waitingMs / 1000)} />
          <div className={styles.note}>
            Working/waiting is measured from state changes this app run — it restarts with
            ShibaTerm.
          </div>
        </>
      )}
      <SessionTokens session={session} />
    </div>
  );
}

/**
 * Tokens and estimated cost for one session, or nothing. Its own component
 * so "nothing recorded" is a single early return, not a condition threaded
 * through five rows.
 */
function SessionTokens({ session }: { session: Session }) {
  const usage = sessionUsage(session);
  if (!hasUsage(usage)) {
    // shibacode records no usage, so a blank block would leave the user
    // wondering whether ShibaTerm failed to read it. State the reason.
    if (session.tool === 'shibacode') {
      return <Row label="Cost" value={<NoCostBadge tool="shibacode" />} />;
    }
    return null;
  }
  const { input, output, cached } = usage;
  const total = totalTokens(usage);
  return (
    <>
      <Row label="Tokens" value={formatTokens(total)} />
      <Row
        label="In · out · cached"
        value={`${formatTokens(input)} · ${formatTokens(output)} · ${formatTokens(cached)}`}
      />
      {session.subagent_tokens > 0 && (
        <Row
          label="Of which subagents"
          value={`${formatTokens(session.subagent_tokens)} · ${sharePercent(session.subagent_tokens, total)}`}
        />
      )}
      {session.model !== null && <Row label="Model" value={session.model} />}
      <div className={styles.note}>
        Counted from {toolDisplayName(session.tool)}&rsquo;s own session log. Set per-model prices
        in the <code>[pricing]</code> section of your config to see a cost estimate.
      </div>
    </>
  );
}

/**
 * Token and cost rollup for a project. The cost line always carries its
 * caveat when it has one: the price table covers only some model families,
 * so the total is a floor and must say what it excludes.
 */
function ProjectTokens({ metrics }: { metrics: Metrics }) {
  // Read live, not passed down: unlike the digest (a labelled snapshot),
  // this panel should follow a billing-mode change immediately.
  const billingMode = useDomainStore((s) => s.billing.billing_mode);
  const cost = describeCost(metrics.cost, billingMode);
  return (
    <>
      <Row label="Tokens" value={formatTokens(totalTokens(metrics.usage))} />
      <Row
        label="In · out · cached"
        value={`${formatTokens(metrics.usage.input)} · ${formatTokens(
          metrics.usage.output,
        )} · ${formatTokens(metrics.usage.cached)}`}
      />
      {cost && <Row label={cost.label} value={cost.value} />}
      {cost?.caveat && <div className={styles.note}>{cost.caveat}.</div>}
    </>
  );
}

/**
 * Aggregate activity for a project: how many sessions, how long they run, which
 * tool actually gets reached for, and the shape of the last eight weeks.
 */
export function ProjectMetrics({ projectId }: { projectId: number }) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  // `metrics === null` means both "still counting" and "the read failed";
  // without this the panel spins forever on a rejection.
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    // Stale-response guard: a fast project switch can resolve A's metrics
    // after B is shown.
    let cancelled = false;
    setMetrics(null);
    setFailed(null);
    invoke<Metrics>('get_session_metrics', { projectId })
      .then((m) => {
        if (!cancelled) setMetrics(m);
      })
      .catch((err) => {
        if (!cancelled) setFailed(formatError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  if (failed !== null) return <ErrorText>Couldn&apos;t load metrics: {failed}</ErrorText>;
  // Split: "still counting" and "nothing to count" are different answers.
  if (metrics === null) return <Placeholder state="loading">Counting sessions…</Placeholder>;
  if (metricsAreEmpty(metrics)) {
    return <Placeholder state="empty">No sessions recorded for this project yet.</Placeholder>;
  }

  const bars = weekBarHeights(metrics.by_week, CHART_HEIGHT);
  const busiest = metrics.by_week.reduce((acc, w) => Math.max(acc, w.sessions), 0);

  return (
    <div className={styles.group} role="group" aria-label="Project metrics">
      <SectionHeading>Activity</SectionHeading>
      <Row
        label="Sessions"
        value={`${metrics.total} total${metrics.live > 0 ? ` · ${metrics.live} live` : ''}${
          metrics.crashed > 0 ? ` · ${metrics.crashed} crashed` : ''
        }`}
      />
      <Row label="Average length" value={formatOptionalDuration(metrics.avg_duration_secs)} />
      <Row label="Total time" value={formatDuration(metrics.total_duration_secs)} />
      <ProjectTokens metrics={metrics} />

      {metrics.by_tool.length > 0 && (
        <div className={styles.toolBreakdown}>
          {metrics.by_tool.map((usage) => (
            <Row
              key={usage.tool}
              label={toolDisplayName(usage.tool)}
              value={
                `${usage.sessions} · avg ${formatOptionalDuration(usage.avg_duration_secs)}` +
                (hasUsage(usage.usage) ? ` · ${formatTokens(totalTokens(usage.usage))} tok` : '')
              }
            />
          ))}
        </div>
      )}

      <div className={styles.chart}>
        <div className={styles.chartCaption}>Sessions per week (peak {busiest})</div>
        <div
          className={styles.bars}
          style={{ height: CHART_HEIGHT }}
          role="img"
          aria-label={metrics.by_week
            .map((w) => `${formatWeekLabel(w.week_start)}: ${w.sessions}`)
            .join(', ')}
        >
          {metrics.by_week.map((week, i) => (
            <div
              key={week.week_start}
              title={`${formatWeekLabel(week.week_start)} — ${week.sessions} session${
                week.sessions === 1 ? '' : 's'
              }`}
              className={styles.bar}
              data-empty={week.sessions === 0 || undefined}
              style={{ height: Math.max(1, bars[i]) }}
            />
          ))}
        </div>
        <div className={styles.axis}>
          <span>{formatWeekLabel(metrics.by_week[0]?.week_start ?? '')}</span>
          <span>this week</span>
        </div>
      </div>
    </div>
  );
}
