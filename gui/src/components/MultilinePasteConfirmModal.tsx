import { useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import type { MultilinePasteDecision } from '../lib/multilinePaste';
import styles from './Modal.module.css';
import payloadStyles from './Osc52ConfirmModal.module.css';

interface Props {
  /** The normalized paste text, already stripped of its trailing newline. */
  text: string;
  onDecide: (decision: MultilinePasteDecision) => void;
}

/** How many lines of the paste the prompt shows before summarizing the rest. */
const PREVIEW_LINES = 5;

/**
 * Confirmation for a multi-line paste into a pane without bracketed paste.
 *
 * Shown because the failure is silent and irreversible: a program that never
 * enabled DECSET 2004 runs each interior newline the instant it arrives, so a
 * copied block of text becomes a batch of commands the user never typed.
 *
 * The preview is the first few lines only — unlike the OSC 52 prompt, this one
 * is about *how many* things will run, not about inspecting an untrusted
 * payload the user can't otherwise see, and the text came from the user's own
 * clipboard. Cancel holds the initial focus: the chord may be pressed while
 * the hand is still moving, and a stray Enter must not run the block.
 */
export default function MultilinePasteConfirmModal({ text, onDecide }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);
  useModalDismiss(() => onDecide('cancel'));

  const lines = text.split('\n');
  const preview = lines.slice(0, PREVIEW_LINES).join('\n');
  const hidden = lines.length - PREVIEW_LINES;

  return (
    <>
      <div className={styles.backdrop} onClick={() => onDecide('cancel')} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Multi-line paste"
        className={styles.anchoredPanel}
      >
        <div className={styles.anchoredHeader}>
          <span className={styles.anchoredTitle}>
            📋 Paste {lines.length} lines into a pane without bracketed paste?
          </span>
        </div>

        <div className={styles.anchoredBody}>
          <div>
            The program in this pane has not turned on bracketed paste, so every line after the
            first runs as soon as it arrives. Paste as one line joins them with spaces, which keeps
            the text a single command you still have to submit.
          </div>
          <pre className={payloadStyles.payload} data-testid="multiline-paste-preview">
            {preview}
          </pre>
          {hidden > 0 && (
            <div className={payloadStyles.meta}>
              …and {hidden} more line{hidden === 1 ? '' : 's'}
            </div>
          )}
        </div>

        <div className={styles.anchoredFooter}>
          <button
            type="button"
            onClick={() => onDecide('cancel')}
            className={styles.smallButton}
            autoFocus
          >
            Cancel
          </button>
          <button type="button" onClick={() => onDecide('one-line')} className={styles.smallButton}>
            Paste as one line
          </button>
          <button
            type="button"
            onClick={() => onDecide('paste')}
            className={styles.primarySmallButton}
          >
            Paste
          </button>
        </div>
      </div>
    </>
  );
}
