import { useRef } from 'react';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { resolveCloseConfirm } from '../lib/confirmCloseSession';
import { useUiStore } from '../stores/ui';
import styles from './Modal.module.css';

interface Props {
  /** What is about to be killed, as shown in the prompt. */
  label: string;
}

/**
 * Confirm tearing down a session whose tool is still running. A confirm, not an undo, since a
 * killed child process can't be restored from a trash entry.
 *
 * Cancel is the default focus and Escape cancels, so the reflex that follows
 * a mistaken ⌘W — hit Escape — keeps the session.
 */
export default function CloseSessionConfirm({ label }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const noun = useUiStore((s) => s.pendingCloseConfirm?.noun ?? 'session');
  useRestoreFocus();
  useFocusTrap(dialogRef);

  // Can appear over the settings drawer or an overlay; `useModalDismiss`'s
  // stack makes one Escape close one dialog.
  useModalDismiss(() => resolveCloseConfirm(false));

  return (
    <>
      {/* `aria-hidden`: a decorative click-catcher, not a control. Escape is
          the keyboard equivalent. */}
      <div
        className={styles.backdrop}
        onClick={() => resolveCloseConfirm(false)}
        aria-hidden="true"
      />
      {/* `.anchoredPanel`, not `.panel`: `.backdrop` is fixed and stacked, so
          an unpositioned panel paints under it and swallows every click. */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Close running ${noun}`}
        className={styles.anchoredPanel}
      >
        <div className={styles.anchoredHeader}>
          <span className={styles.anchoredTitle}>Close running {noun}?</span>
        </div>

        <div className={styles.anchoredBody}>
          <div className={styles.caution}>
            {label} is still running. Closing it kills{' '}
            {noun === 'terminal' ? 'it' : 'the tool and anything it started'}, and there is no undo.
          </div>
        </div>

        <div className={styles.anchoredFooter}>
          <button
            type="button"
            className={styles.smallButton}
            onClick={() => resolveCloseConfirm(false)}
            autoFocus
          >
            Keep open
          </button>
          <button
            type="button"
            className={styles.dangerButton}
            onClick={() => resolveCloseConfirm(true)}
          >
            Close {noun}
          </button>
        </div>
      </div>
    </>
  );
}
