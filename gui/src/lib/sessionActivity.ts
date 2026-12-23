import type { SessionActivity, SessionStatus } from '../types';

/**
 * The one line under a sidebar row saying what a session is doing, shown only mid-turn, or
 * while a finished turn left a shell running (idle otherwise renders nothing). Two sources:
 * `SessionActivity` (the tool's own JSONL) wins when present; the scraped terminal spinner
 * fills in otherwise, since only it carries elapsed time and token counts.
 */

/** Leading glyph on a named tool call. Purely decorative — the label carries the meaning. */
const RUNNING_TOOL_GLYPH = '⚙';

/** The backend's `extract_background_shells` output. */
const BACKGROUND_SHELLS = /^\d+ shells? still running$/;

export interface ActivityLine {
  /** Rendered text, glyph included. */
  text: string;
  /** Screen-reader label, which names the state rather than showing a glyph. */
  ariaLabel: string;
}

export function activityLine(
  status: SessionStatus,
  activity: SessionActivity | undefined,
  progress: string | undefined,
): ActivityLine | null {
  // A finished turn may leave a shell running; the phrase is matched so a
  // stale spinner can't pass as it.
  if (status === 'waiting' && progress && BACKGROUND_SHELLS.test(progress)) {
    return { text: progress, ariaLabel: `Background: ${progress}` };
  }
  // Only `active` means mid-turn; status is checked rather than trusted so a
  // stale entry can't claim an idle session is mid-build.
  if (status !== 'active') return null;

  // Only `running_tool` may name itself; `awaiting_input` falls through to
  // the spinner — right for the window where a new turn started but the
  // JSONL still ends on the previous turn's `end_turn`.
  if (activity?.kind === 'running_tool' && activity.detail !== null) {
    return {
      text: `${RUNNING_TOOL_GLYPH} ${activity.detail}`,
      ariaLabel: `Running: ${activity.detail}`,
    };
  }

  if (progress) {
    return { text: progress, ariaLabel: `Activity: ${progress}` };
  }

  return null;
}
