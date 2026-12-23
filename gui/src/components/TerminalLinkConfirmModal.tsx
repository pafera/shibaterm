import { useRef } from 'react';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import styles from './Modal.module.css';

interface Props {
  /** What the link showed on screen — not what it actually opens. */
  displayText: string;
  /** The escape sequence's real target, decoded before this is shown. */
  uri: string;
  onDeny: () => void;
  onAllow: () => void;
}

/**
 * Confirmation for an OSC 8 hyperlink whose displayed text differs from its
 * target — never `window.confirm`, which doesn't exist under WKWebView and
 * would block the one JS thread the link handler runs on. See
 * `Osc52ConfirmModal` for the same constraint.
 *
 * Shown only when `displayText !== uri`: a link that displays its own target
 * (the common case, and everything `WebLinksAddon` auto-detects) opens
 * straight through.
 */
export default function TerminalLinkConfirmModal({ displayText, uri, onDeny, onAllow }: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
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
        aria-label="Confirm link destination"
        className={styles.anchoredPanel}
      >
        <div className={styles.anchoredHeader}>
          <span className={styles.anchoredTitle}>🔗 This link doesn&rsquo;t go where it says</span>
        </div>

        <div className={styles.anchoredBody}>
          <div>
            Terminal output can label a link with any text — the address below is where it actually
            goes.
          </div>
          <div className={styles.code}>{displayText}</div>
          <div>opens</div>
          <div className={styles.code}>{uri}</div>
        </div>

        <div className={styles.anchoredFooter}>
          {/* Focus starts on Cancel: a terminal user presses Enter reflexively
              when a panel appears, and this panel's other button opens a link
              that lied about its destination. */}
          <button type="button" onClick={onDeny} className={styles.smallButton} autoFocus>
            Cancel
          </button>
          <button type="button" onClick={onAllow} className={styles.primarySmallButton}>
            Open anyway
          </button>
        </div>
      </div>
    </>
  );
}
