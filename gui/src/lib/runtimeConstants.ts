import shared from '../../shared/runtime-constants.json';

/**
 * `shared/runtime-constants.json` is the single declaration.
 */

/**
 * How often the frontend pings `renderer_heartbeat`. While WebContent is alive these fire. The
 * backend's staleness window is a multiple of this interval, from the same declaration.
 */
export const RENDERER_HEARTBEAT_MS = shared.renderer_heartbeat_ms;

/**
 * Staleness threshold for the monitor heartbeat, as a multiple of the cadence
 * the backend reports per beat. Fixed at 1× the idle cadence left zero margin —
 * scheduling jitter or WKWebView timer throttling tripped the "tracking
 * paused" alarm on a healthy app. 3× tolerates two missed beats.
 */
export const HEARTBEAT_STALE_CADENCE_MULTIPLE = 3;

/**
 * Staleness threshold before the first beat arrives, when cadence isn't known
 * yet. Assumes the backend's slowest tick, widened by the same multiple as a
 * known cadence — computed rather than a literal so a stretched idle cadence
 * can't leave a fallback that fires during normal idle.
 */
export const HEARTBEAT_STALE_FALLBACK_MS =
  shared.monitor_tick_idle_secs * 1000 * HEARTBEAT_STALE_CADENCE_MULTIPLE;

/** Backend's fastest beat interval, ms. Exposed so tests can assert derived thresholds stay above it. */
export const MONITOR_TICK_ACTIVE_MS = shared.monitor_tick_active_secs * 1000;

/**
 * Shortest transcript-search query the backend will run. The palette applies
 * the same floor before invoking — shared rather than restated, since a lower
 * palette floor would send requests that always come back empty and a higher
 * one would silently narrow what's findable.
 */
export const TRANSCRIPT_SEARCH_MIN_QUERY_LEN = shared.transcript_search_min_query_len;

/**
 * Longest single prompt the queue accepts. Well past any real instruction; a
 * guard on a paste. Shared because a prompt can now arrive from outside this
 * process — an MCP client queueing one — and a limit enforced on only one of
 * the two paths is a limit on neither.
 */
export const MAX_PROMPT_CHARS = shared.max_prompt_chars;
