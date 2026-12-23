import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { broadcastPrompt, broadcastTargets } from '../lib/broadcastPrompt';
import { canSendNow, sendPromptNow } from '../lib/sendNow';
import { logRejection } from '../lib/diagnosticLog';
import { toolDisplayName } from '../lib/tool';
import ErrorText from './ErrorText';
import type { ToolCapabilities } from '../types';
import styles from './Modal.module.css';

interface Props {
  onClose: () => void;
  /** Pre-ticked, from the sidebar's own selection — still filtered to eligible targets. */
  initialSelection?: number[];
}

/**
 * Queue one prompt into several waiting sessions at once.
 *
 * Reuses the per-session prompt queue rather than inventing a second one —
 * see `lib/broadcastPrompt.ts`. Selection here is this modal's own (not the
 * sidebar's bulk-selection state), so opening it from the palette with
 * nothing ticked still offers every eligible session.
 */
export default function BroadcastPromptModal({ onClose, initialSelection = [] }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);
  useModalDismiss(onClose);

  const sessions = useDomainStore((s) => s.sessions);
  const [capabilities, setCapabilities] = useState<Map<string, ToolCapabilities>>(new Map());
  const [selected, setSelected] = useState<Set<number>>(new Set(initialSelection));
  const [prompt, setPrompt] = useState('');
  const [sendNow, setSendNow] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    invoke<ToolCapabilities[]>('list_tool_capabilities')
      .then((list) => {
        if (Array.isArray(list)) setCapabilities(new Map(list.map((c) => [c.id, c])));
      })
      .catch(logRejection('list_tool_capabilities'));
  }, []);

  const targets = useMemo(() => broadcastTargets(sessions, capabilities), [sessions, capabilities]);

  // Only what's still eligible: a session ticked before its tool's
  // capabilities loaded, or that has since stopped waiting, is dropped
  // rather than sent to.
  useEffect(() => {
    const eligible = new Set(targets.map((s) => s.id));
    setSelected((current) => new Set([...current].filter((id) => eligible.has(id))));
    // Only when the eligible set changes shape, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targets.length]);

  const toggle = (id: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const send = () => {
    if (selected.size === 0) return setError('Select at least one session.');
    setSending(true);
    setError(null);
    if (sendNow) {
      const byId = new Map(sessions.map((s) => [s.id, s]));
      for (const id of selected) {
        // A session not ready to take a prompt this instant is queued instead,
        // so ticking Send now never loses the text.
        if (canSendNow(byId.get(id))) void sendPromptNow(id, prompt);
        else useUiStore.getState().enqueuePrompt(id, prompt);
      }
      setSending(false);
      onClose();
      return;
    }
    const { delivered, failed } = broadcastPrompt(prompt, [...selected], (id, text) =>
      useUiStore.getState().enqueuePrompt(id, text),
    );
    setSending(false);
    if (failed.length === 0) {
      onClose();
      return;
    }
    setError(
      `Queued into ${delivered.length} of ${delivered.length + failed.length}. ` +
        `Failed: ${failed.map((f) => f.error).join('; ')}`,
    );
    setSelected(new Set(failed.map((f) => f.sessionId)));
  };

  return (
    <div
      className={styles.scrim}
      role="presentation"
      onClick={(e) => {
        if (!sending && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Broadcast prompt"
        className={styles.panel}
      >
        <div className={styles.title}>Broadcast Prompt</div>

        {targets.length === 0 ? (
          <div className={styles.fieldWide}>
            No sessions are currently waiting for input on a tool that reports its own status.
          </div>
        ) : (
          <div className={styles.fieldWide}>
            <div className={styles.fieldLabelWide}>
              Waiting sessions ({selected.size}/{targets.length} selected)
            </div>
            {targets.map((session) => (
              <label key={session.id} className={styles.checkboxRow}>
                <input
                  type="checkbox"
                  checked={selected.has(session.id)}
                  onChange={() => toggle(session.id)}
                  aria-label={`Include session: ${toolDisplayName(session.tool)} — ${session.title ?? session.id}`}
                />
                {toolDisplayName(session.tool)}
                {session.title ? ` — ${session.title}` : ''}
              </label>
            ))}
          </div>
        )}

        <div className={styles.fieldWide}>
          <textarea
            className={styles.input}
            placeholder={
              sendNow
                ? 'Sent to every selected session as a prompt right now…'
                : 'Sent to every selected session when its own turn ends…'
            }
            value={prompt}
            rows={3}
            aria-label="Broadcast prompt text"
            onChange={(e) => setPrompt(e.target.value)}
          />
          <p className={styles.chipCaveat}>
            {sendNow
              ? 'Delivered now, submitted. A session that is not waiting this instant falls back to its queue.'
              : 'A queued prompt is typed in only when a session’s next turn ends. These sessions are ' +
                'waiting now, so a queued prompt waits until then — tick Send now to deliver it immediately.'}
          </p>
        </div>

        {error !== null && <ErrorText className={styles.error}>{error}</ErrorText>}

        <div className={styles.actions}>
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={sendNow}
              onChange={(e) => setSendNow(e.target.checked)}
              aria-label="Send now"
            />
            Send now
          </label>
          <button type="button" className={styles.cancelButton} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={send}
            disabled={sending || prompt.trim() === '' || selected.size === 0}
          >
            {sendNow ? 'Send now to' : 'Queue into'} {selected.size || ''} session
            {selected.size === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
