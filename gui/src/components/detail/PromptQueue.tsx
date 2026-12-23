import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useUiStore } from '../../stores/ui';
import ErrorText from '../ErrorText';
import { logRejection } from '../../lib/diagnosticLog';
import { isImeComposing } from '../../lib/imeSubmit';
import { queueUnavailableReason } from '../../lib/promptQueue';
import { canSendNow, sendPromptNow } from '../../lib/sendNow';
import { toolDisplayName } from '../../lib/tool';
import type { Session, ToolCapabilities } from '../../types';
import styles from './PromptQueue.module.css';

// Code-split: template authoring UI is only needed the moment someone opens
// it, not on every mount of a queue that most sessions never use.
const PromptTemplatesModal = lazy(() => import('../PromptTemplatesModal'));

/**
 * The queue of prompts waiting to be typed into one session, so a known
 * multi-step job can be entered up front instead of one round trip per turn.
 *
 * Queue/dispatch rule lives in `lib/promptQueue.ts`; delivery in
 * `hooks/usePromptQueue.ts`. This is the surface.
 */
export default function PromptQueue({ session }: { session: Session }) {
  const [draft, setDraft] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capability, setCapability] = useState<ToolCapabilities | undefined>();
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const {
    queued,
    failures,
    enqueuePrompt,
    removeQueuedPrompt,
    clearPromptQueue,
    clearPromptDeliveryFailures,
    cleared,
    undoClearPromptQueue,
  } = useUiStore(
    useShallow((s) => ({
      queued: s.promptQueues[session.id],
      failures: s.promptDeliveryFailures[session.id] ?? 0,
      enqueuePrompt: s.enqueuePrompt,
      removeQueuedPrompt: s.removeQueuedPrompt,
      clearPromptQueue: s.clearPromptQueue,
      clearPromptDeliveryFailures: s.clearPromptDeliveryFailures,
      cleared: s.clearedPromptQueues[session.id],
      undoClearPromptQueue: s.undoClearPromptQueue,
    })),
  );

  useEffect(() => {
    let cancelled = false;
    invoke<ToolCapabilities[]>('list_tool_capabilities')
      .then((list) => {
        if (cancelled || !Array.isArray(list)) return;
        setCapability(list.find((c) => c.id === session.tool));
      })
      .catch(logRejection('list_tool_capabilities'));
    return () => {
      cancelled = true;
    };
  }, [session.tool]);

  // Said in full, not a disabled box: a greyed-out field can't say "this tool's status is a guess".
  const unavailable = queueUnavailableReason(session, capability);
  if (unavailable !== null) {
    return (
      <div className={styles.group} role="group" aria-label="Prompt queue">
        <div className={styles.heading}>Prompt queue</div>
        <div className={styles.note}>{unavailable}</div>
      </div>
    );
  }

  const submit = () => {
    const refused = enqueuePrompt(session.id, draft);
    setError(refused);
    if (refused === null) {
      setDraft('');
      inputRef.current?.focus();
    }
  };

  // Deliver the draft immediately rather than behind the next turn. Only
  // offered while the session is waiting: against a running turn it would type
  // into the agent, which is exactly what the queue exists to avoid.
  const sendNow = () => {
    if (draft.trim() === '') return;
    void sendPromptNow(session.id, draft).then((ok) => {
      if (ok) {
        setDraft('');
        inputRef.current?.focus();
      }
    });
  };

  const prompts = queued ?? [];

  return (
    <div className={styles.group} role="group" aria-label="Prompt queue">
      <div className={styles.heading}>Prompt queue</div>
      {/* A rejected write_pty requeues silently otherwise, indistinguishable
          from a queue patiently waiting. Count, not a list: the prompt itself
          is already visible below; what's missing is that delivery failed. */}
      {failures > 0 && (
        <div className={styles.failure} role="status">
          <span>
            {failures === 1
              ? 'A prompt could not be delivered and was put back.'
              : `${failures} deliveries failed; the prompts were put back.`}{' '}
            They will be retried at the next turn.
          </span>
          <button
            type="button"
            className={styles.remove}
            onClick={() => clearPromptDeliveryFailures(session.id)}
            aria-label="Dismiss delivery failure notice"
          >
            ✕
          </button>
        </div>
      )}
      {/* Cheapest destructive action to make undoable: in-memory only, nothing else changed. */}
      {cleared !== undefined && cleared.length > 0 && (
        <div className={styles.note}>
          Cleared {cleared.length} prompt{cleared.length === 1 ? '' : 's'}.{' '}
          <button
            type="button"
            className={styles.action}
            onClick={() => undoClearPromptQueue(session.id)}
          >
            Undo
          </button>
        </div>
      )}
      {prompts.length > 0 && (
        <ol className={styles.list} aria-label="Queued prompts">
          {prompts.map((prompt, i) => (
            <li key={`${i}-${prompt}`} className={styles.row}>
              <span className={styles.position} aria-hidden="true">
                {i + 1}
              </span>
              <span className={styles.prompt} title={prompt}>
                {prompt}
              </span>
              <button
                type="button"
                className={styles.remove}
                onClick={() => removeQueuedPrompt(session.id, i)}
                aria-label={`Remove queued prompt ${i + 1}`}
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
      <textarea
        ref={inputRef}
        className={styles.input}
        value={draft}
        rows={2}
        placeholder="Send this when the current turn ends…"
        aria-label="Prompt to queue"
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Enter queues; Shift+Enter is a newline, matching other message boxes.
          if (e.key === 'Enter' && !e.shiftKey && !isImeComposing(e)) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.action}
          onClick={submit}
          disabled={draft.trim() === ''}
        >
          Queue
        </button>
        {canSendNow(session) && (
          <button
            type="button"
            className={styles.action}
            onClick={sendNow}
            disabled={draft.trim() === ''}
          >
            Send now
          </button>
        )}
        {prompts.length > 0 && (
          <button
            type="button"
            className={styles.action}
            onClick={() => clearPromptQueue(session.id)}
          >
            Clear all
          </button>
        )}
        <button type="button" className={styles.action} onClick={() => setShowTemplates(true)}>
          Templates…
        </button>
      </div>
      {error !== null && <ErrorText className={styles.error}>{error}</ErrorText>}
      <div className={styles.note}>
        Each prompt is typed in and submitted when {toolDisplayName(session.tool)}&rsquo;s own state
        says the turn ended — not on a timer. A session that is waiting right now has no turn to
        end, so its prompt waits until the next one; Send now delivers it immediately. Queues are
        not saved across restarts.
      </div>
      {showTemplates && (
        <Suspense fallback={null}>
          <PromptTemplatesModal
            onClose={() => setShowTemplates(false)}
            onUse={(text) => enqueuePrompt(session.id, text)}
          />
        </Suspense>
      )}
    </div>
  );
}
