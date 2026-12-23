import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PricedUsageBucket } from '../../types';
import { scaleBars } from '../../lib/metrics';
import { formatUsd } from '../../lib/tokens';
import { axisTickIndices } from '../../lib/trends';
import Placeholder from '../Placeholder';
import styles from './SessionCostTimeline.module.css';

/**
 * Spend drawn against wall-clock time, one bar per `session_usage_samples` bucket (5 minutes)
 * — never labelled "per turn": a bucket does not line up with a turn.
 *
 * Buckets on the same model are summed into one bar; a bucket that spans two
 * models draws as one bar whose dollar figure is both rows' cost added
 * together, so the axis stays one bar per unit of time rather than splitting
 * a five-minute window into sub-bars nobody asked for.
 */

/** Tallest a bucket bar draws, in px — matches Trends.tsx's DAY_CHART_HEIGHT. */
const CHART_HEIGHT = 56;
/** Most axis time labels drawn before they'd overlap. */
const MAX_TICKS = 7;

interface SessionCostTimelineProps {
  sessionId: number;
}

interface Bucket {
  bucketStart: number;
  usd: number;
  unpriced: boolean;
}

function collapseByBucket(rows: PricedUsageBucket[]): Bucket[] {
  const byStart = new Map<number, Bucket>();
  for (const row of rows) {
    const existing = byStart.get(row.bucket_start);
    const usd = row.spend.cost.usd;
    const unpriced = row.spend.cost.unpriced_sessions > 0;
    if (existing) {
      existing.usd += usd;
      existing.unpriced = existing.unpriced || unpriced;
    } else {
      byStart.set(row.bucket_start, { bucketStart: row.bucket_start, usd, unpriced });
    }
  }
  return Array.from(byStart.values()).sort((a, b) => a.bucketStart - b.bucketStart);
}

/** Wall-clock time of day for a bucket start, e.g. "2:35 PM" — never "turn N". */
function formatBucketTime(bucketStart: number): string {
  return new Date(bucketStart * 1000).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export default function SessionCostTimeline({ sessionId }: SessionCostTimelineProps) {
  const [rows, setRows] = useState<PricedUsageBucket[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    invoke<PricedUsageBucket[]>('get_session_cost_timeline', { sessionId })
      .then((r) => {
        if (!cancelled) setRows(r);
      })
      .catch(() => {
        // Not worth a banner: the surrounding panel still answers everything it did before.
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const buckets = useMemo(() => collapseByBucket(rows ?? []), [rows]);
  const heights = useMemo(
    () =>
      scaleBars(
        buckets.map((b) => b.usd),
        CHART_HEIGHT,
      ),
    [buckets],
  );
  const ticks = useMemo(() => axisTickIndices(buckets.length, MAX_TICKS), [buckets.length]);

  if (rows === null) return <Placeholder state="loading">Reading spend over time…</Placeholder>;
  if (buckets.length === 0) {
    return <Placeholder state="empty">No spend recorded for this session yet.</Placeholder>;
  }

  const total = buckets.reduce((acc, b) => acc + b.usd, 0);
  const anyUnpriced = buckets.some((b) => b.unpriced);

  return (
    <section className={styles.section} aria-label="Spend over time">
      <h3 className={styles.heading}>Spend over time</h3>
      <div className={styles.caption}>
        {formatUsd(total)} across {buckets.length} five-minute bucket
        {buckets.length === 1 ? '' : 's'}
        {anyUnpriced ? ' · some buckets include a model with no price set' : ''}
      </div>
      <div
        className={styles.bars}
        style={{ height: CHART_HEIGHT }}
        role="img"
        aria-label={buckets
          .map(
            (b) =>
              `${formatBucketTime(b.bucketStart)}: ${formatUsd(b.usd)}${b.unpriced ? ' (includes an unpriced model)' : ''}`,
          )
          .join(', ')}
      >
        {buckets.map((bucket, i) => (
          <div
            key={bucket.bucketStart}
            className={styles.bar}
            data-empty={bucket.usd <= 0 || undefined}
            data-unpriced={bucket.unpriced || undefined}
            style={{ height: Math.max(1, heights[i]) }}
            title={`${formatBucketTime(bucket.bucketStart)} — ${formatUsd(bucket.usd)}`}
          />
        ))}
      </div>
      <div className={styles.axis} aria-hidden="true">
        {ticks.map((i) => (
          <span
            key={buckets[i].bucketStart}
            className={styles.tick}
            style={{
              left: `${buckets.length === 1 ? 0 : (i / (buckets.length - 1)) * 100}%`,
            }}
            data-anchor={i === 0 ? 'start' : i === buckets.length - 1 ? 'end' : 'middle'}
          >
            {formatBucketTime(buckets[i].bucketStart)}
          </span>
        ))}
      </div>
    </section>
  );
}
