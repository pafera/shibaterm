import { invoke } from '@tauri-apps/api/core';
import { copyToClipboard } from './clipboard';
import type { TranscriptSearchHit, TranscriptSnippet } from '../types';

/**
 * Cross-session transcript search, resolved to a jump target.
 *
 * The stored transcript has no per-message id: it is rendered terminal output
 * (ANSI stripped, redaction applied) written once at flush time. So the
 * smallest *stable* identity a matching line has is its 1-based ordinal — the
 * number the search already returns — rather than an invented message id. This
 * is what a viewer is pointed at to land on the matching turn.
 */

/** Where "jump to this message" lands: the session, the phrase to keep
 *  highlighting, and the 1-based line ordinal that identifies the match. */
export interface TranscriptJump {
  sessionId: number;
  query: string;
  /** 1-based line number within the stored transcript. */
  line: number;
}

/**
 * Resolve a search snippet to its jump target. `phrase` is carried through so
 * the viewer keeps highlighting the term that found it.
 */
export function transcriptJumpTarget(
  hit: TranscriptSearchHit,
  snippet: TranscriptSnippet,
  phrase: string,
): TranscriptJump {
  return { sessionId: hit.session_id, query: phrase, line: snippet.line };
}

/**
 * Copy the shell command that resumes the session behind a hit. The companion to jumping to a
 * line: reopen the conversation, then land on the message.
 */
export async function copyResumeCommandFor(sessionId: number): Promise<void> {
  copyToClipboard(await invoke<string>('get_session_resume_command', { sessionId }));
}
