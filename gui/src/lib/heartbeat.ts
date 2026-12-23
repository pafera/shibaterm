/**
 * Two unhealthy states: *dead* (no beats within `cadence_ms`) and *degraded*
 * (beats arriving but every tick failing, via `error_count`). A third,
 * *stopped*, can't be inferred from silence alone, so the backend reports it
 * explicitly via `monitor_dead`.
 */

export interface HeartbeatPayload {
  ts: number;
  /** Consecutive failing ticks; 0 when healthy. Optional so a beat from an
   *  older backend build degrades to "healthy" rather than throwing. */
  error_count?: number;
  /** Message from the most recent failing tick, null when it succeeded. */
  last_error?: string | null;
  /** The interval the backend is about to sleep for, in ms. */
  cadence_ms?: number;
  /** Times the supervisor has rebuilt the tracker after a panic, within the
   *  current crash episode. 0 if the monitor never fell over. */
  restarts?: number;
}

/** Emitted once, when the monitor supervisor gives up for good. */
export interface MonitorDeadPayload {
  /** Restarts attempted before giving up. */
  restarts?: number;
  /** The panic that ended it. */
  last_error?: string | null;
}

/**
 * How long without a beat means the monitor is wedged, given the cadence the
 * last beat reported. Falls back to the slowest cadence the backend can pick
 * when the payload carries none (no beat yet, or an older build).
 */
export function staleThresholdMs(
  cadenceMs: number | undefined,
  multiple: number,
  fallbackMs: number,
): number {
  if (cadenceMs === undefined || !Number.isFinite(cadenceMs) || cadenceMs <= 0) {
    return fallbackMs;
  }
  // Floor of cadence+1s so a short/future cadence can't shrink to a zero-margin threshold.
  return Math.max(cadenceMs * multiple, cadenceMs + 1_000);
}

/** Whether sustained tick failures warrant the degraded banner. */
export function isDegraded(errorCount: number | undefined, threshold: number): boolean {
  return (errorCount ?? 0) >= threshold;
}

/** Body text for the degraded banner. Names the actual failure when reported,
 *  since the cause is already in the payload. */
export function degradedBannerBody(
  errorCount: number | undefined,
  lastError: string | null | undefined,
): string {
  const count = errorCount ?? 0;
  const lead = `Session tracking has failed ${count} times in a row.`;
  const reason = lastError?.trim();
  return reason ? `${lead} Last error: ${reason}` : lead;
}

/** Body text for the stopped banner: unlike degraded/stale, this one does not recover on its own. */
export function monitorDeadBannerBody(
  restarts: number | undefined,
  lastError: string | null | undefined,
): string {
  const count = restarts ?? 0;
  const attempts =
    count > 0
      ? `The session monitor crashed and did not recover after ${count} restart${count === 1 ? '' : 's'}.`
      : 'The session monitor crashed and could not be restarted.';
  const reason = lastError?.trim();
  const cause = reason ? ` Last error: ${reason}` : '';
  return `${attempts}${cause} Restart the app to resume tracking; your sessions keep running until then.`;
}
