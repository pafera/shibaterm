import { notifyInfo } from './notifications';
import { toolDisplayName } from './tool';
import type { ResumeOutcome, Tool } from '../types';

/**
 * Say the one thing a resumed pane cannot show for itself: the tool had no
 * record of the conversation, so what just opened is a new one rather than
 * the history the user clicked for. Silence here reads as lost history.
 *
 * No-ops for an ordinary resume, so every `resume_session` caller can pass
 * its outcome straight through.
 */
export function notifyIfConversationLost(outcome: ResumeOutcome, tool: Tool): void {
  if (!outcome.lost_conversation) return;
  // Empty when the caller resumed a session the store hasn't loaded; the
  // sentence still reads without the tool's name.
  const named = tool ? `${toolDisplayName(tool)} ` : '';
  notifyInfo(
    `Started a new ${named}session`,
    'The previous conversation is no longer in the tool’s own history, so it could not be resumed.',
  );
}
