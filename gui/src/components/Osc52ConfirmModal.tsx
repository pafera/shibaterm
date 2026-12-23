import { useRef, useState } from 'react';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import styles from './Modal.module.css';
import payloadStyles from './Osc52ConfirmModal.module.css';

interface Props {
  /** Pane the write came from, named so it's unambiguous with several panes open. */
  paneLabel: string;
  /** The decoded text a program in the PTY asked to put on the clipboard. */
  preview: string;
  onDeny: () => void;
  onAllow: (rememberForSession: boolean) => void;
}

/**
 * Size, line count, and the two shapes that make a clipboard write dangerous:
 * a trailing newline (a pasted line auto-executes) and non-printing control
 * characters that render as nothing.
 */
function describePayload(text: string): string {
  const lines = text.split('\n').length;
  const parts = [`${text.length} characters`, `${lines} line${lines === 1 ? '' : 's'}`];
  if (text.endsWith('\n')) parts.push('ends with a newline');
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(text)) parts.push('non-printing characters');
  return parts.join(' · ');
}

/**
 * Confirmation for an OSC 52 clipboard write requested by PTY output — never
 * `window.confirm`, which doesn't exist under WKWebView and would block the
 * one JS thread the OSC handler runs on.
 *
 * The payload is shown verbatim, in full and scrollable, newlines included:
 * the clipboard gets the whole decoded text, so a one-line, length-capped
 * preview let a benign first line hide a hostile second one. The initial focus
 * is Deny, not Allow — the prompt appears asynchronously while the user may be
 * typing, and a stray Enter must not approve an unreviewed write.
 *
 * Shown once per pane per session under the "ask" policy; "remember for this
 * session" (in-memory only, cleared on tab close) is what lets a chatty tool
 * (tmux, an editor's yank) stop re-prompting without changing the global
 * setting.
 */
export default function Osc52ConfirmModal({ paneLabel, preview, onDeny, onAllow }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [remember, setRemember] = useState(false);
  useRestoreFocus();
  useFocusTrap(dialogRef);
  useModalDismiss(onDeny);

  return (
    <>
      <div className={styles.backdrop} onClick={onDeny} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Clipboard write requested"
        className={styles.anchoredPanel}
      >
        <div className={styles.anchoredHeader}>
          <span className={styles.anchoredTitle}>
            📋 {paneLabel} wants to copy to the clipboard
          </span>
        </div>

        <div className={styles.anchoredBody}>
          <div>
            A program running in this pane sent an OSC 52 request to write the system clipboard.
            This is terminal output, not something you selected — anything running there (an AI CLI,
            an SSH session, a script) can trigger it.
          </div>
          <pre className={payloadStyles.payload} data-testid="osc52-payload">
            {preview}
          </pre>
          <div className={payloadStyles.meta}>{describePayload(preview)}</div>
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            Allow for the rest of this session in this pane
          </label>
        </div>

        <div className={styles.anchoredFooter}>
          <button type="button" onClick={onDeny} className={styles.smallButton} autoFocus>
            Deny
          </button>
          <button
            type="button"
            onClick={() => onAllow(remember)}
            className={styles.primarySmallButton}
          >
            Allow
          </button>
        </div>
      </div>
    </>
  );
}
