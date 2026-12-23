import { useUiStore } from '../stores/ui';
import { notifyError } from '../lib/notifications';
import { useTauriListenerEffect } from './useTauriListenerEffect';
import type { PromptQueuedEvent } from './tauriEventTypes';

/**
 * A prompt an MCP client queued for a session from outside this window. Joins
 * the same in-memory queue a typed one does, so delivery, the cap and the
 * undo are one mechanism rather than two.
 */
export function usePromptQueueEvents(): void {
  useTauriListenerEffect((register) => {
    register<PromptQueuedEvent>('prompt_queued', (event) => {
      const { session_id, text } = event.payload;
      // The store's own refusals apply — a full queue or an over-long prompt
      // is reported here rather than silently dropped, since the agent that
      // queued it is not watching this window.
      const error = useUiStore.getState().enqueuePrompt(session_id, text);
      if (error !== null) notifyError('Could not queue that prompt', error);
    });
  });
}
