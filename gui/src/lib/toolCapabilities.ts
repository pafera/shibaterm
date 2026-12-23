import type { ToolCapabilities } from '../types';

/**
 * Turns the backend's eight-boolean capability matrix into the two sentences
 * that change a decision: what you get, and what you give up. Only absences
 * are spelled out — a fully-capable tool doesn't need to be told it does
 * everything.
 */

/** Copy for each absent capability, in the picker's words. */
const ABSENT: Record<
  'can_resume' | 'authoritative_state' | 'tracks_usage' | 'auto_titles' | 'discoverable',
  string
> = {
  can_resume: 'every launch starts a new conversation',
  authoritative_state: 'status is inferred from the screen, so it lags and can be wrong',
  tracks_usage: 'no token counts, so no cost estimate and no budget enforcement',
  auto_titles: 'sessions keep a generic label',
  discoverable: 'sessions started outside ShibaTerm are not imported',
};

const ORDER = [
  'can_resume',
  'authoritative_state',
  'tracks_usage',
  'auto_titles',
  'discoverable',
] as const;

/**
 * Capabilities this tool lacks, worst first — ordered by what a user notices
 * soonest (can't-resume changes daily use; no-discovery doesn't). Also the
 * order the summary reads in.
 */
export function missingCapabilities(caps: ToolCapabilities): string[] {
  return ORDER.filter((key) => !caps[key]).map((key) => ABSENT[key]);
}

/**
 * One-line summary for the tool chip's tooltip, or `null` when there is
 * nothing to say. Null for a fully-capable tool — a tooltip that always says
 * "everything works" trains people to stop reading it.
 */
export function capabilitySummary(caps: ToolCapabilities): string | null {
  if (!caps.available) {
    return `${caps.display_name} was not found on your PATH`;
  }
  const missing = missingCapabilities(caps);
  if (missing.length === 0) return null;
  return `${caps.display_name}: ${missing.join('; ')}.`;
}

/**
 * Short badge beside a tool's name in the picker, or `null` with nothing to
 * disclose. Deliberately vague — names the single most-noticed gap rather
 * than a count, since "no token counts" is actionable and "limited (3)" isn't.
 */
export function capabilityBadge(caps: ToolCapabilities): string | null {
  if (!caps.available) return 'not on PATH';
  if (!caps.can_resume) return 'no resume';
  if (!caps.tracks_usage) return 'no token counts';
  if (!caps.authoritative_state) return 'inferred status';
  return null;
}
