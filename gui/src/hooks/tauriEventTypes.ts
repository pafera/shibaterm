import type { RateLimits, Session, SessionActivity, SessionContext } from '../types';

export interface PtyOutputEvent {
  session_id: number;
  // A JSON number array would inflate the wire and force a per-byte parse on the WebView main
  // thread.
  data: string;
}

export interface SessionStatusEvent {
  session_id: number;
  status: Session['status'];
  pending_approval?: string | null;
}

/** A session was marked stuck (`since_ms`: when its transcript last moved) or cleared. */
export interface SessionStuckEvent {
  session_id: number;
  since_ms: number | null;
}

export interface SessionReapedEvent {
  session_id: number;
  idle_mins: number;
}

export interface SessionTitleEvent {
  session_id: number;
  // null is an explicit clear — an empty/whitespace rename hands the session back to the
  // watcher's auto-title.
  title: string | null;
}

/** Tags after a write, whichever process made it — see `app::tasks::mcp_inbox`. */
export interface SessionTagsEvent {
  session_id: number;
  tags: string[];
}

/**
 * A prompt an MCP client queued for a session. It joins the same in-memory
 * queue a typed one does, so delivery, the cap and the undo are one mechanism
 * rather than two.
 */
export interface PromptQueuedEvent {
  session_id: number;
  text: string;
}

export interface SessionProgressEvent {
  session_id: number;
  // null is an explicit clear (tool finished its turn / no spinner on screen).
  progress: string | null;
}

export interface SessionActivityEvent {
  session_id: number;
  activity: SessionActivity;
}

export interface SessionContextEvent extends SessionContext {
  session_id: number;
}

export interface TerminalActiveProcessEvent {
  terminal_id: number;
  process: string | null;
}

/**
 * A Codex session reported its plan's rate-limit windows. Emitted on the same
 * `token_count` event a token count rides.
 */
export interface SessionRateLimitsEvent {
  session_id: number;
  rate_limits: RateLimits;
}
