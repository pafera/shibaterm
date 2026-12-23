import type { ReactNode } from 'react';
import styles from '../TerminalTab.module.css';

interface TerminalOverlayPanelProps {
  title: string;
  /** Overrides the default title colour, e.g. red for a crash. */
  titleColor?: string;
  onDismiss?: () => void;
  dismissLabel?: string;
  children?: ReactNode;
}

/**
 * Centred panel for "this pane is not a live terminal right now" states:
 * resuming a dormant session, a failed resume, session-ended.
 *
 * Clicks pass through to xterm outside the panel's controls, so scrollback stays selectable. See `.overlay`.
 */
export default function TerminalOverlayPanel({
  title,
  titleColor,
  onDismiss,
  dismissLabel,
  children,
}: TerminalOverlayPanelProps) {
  return (
    <div className={styles.overlay}>
      <div className={styles.overlayPanel} role="status" aria-live="polite">
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel ?? 'Dismiss'}
            title="Dismiss"
            className={styles.overlayDismiss}
          >
            ×
          </button>
        )}
        <div
          className={styles.overlayTitle}
          style={titleColor ? { color: titleColor } : undefined}
          data-dismissable={onDismiss ? 'true' : undefined}
          data-has-body={children ? 'true' : undefined}
        >
          {title}
        </div>
        {children}
      </div>
    </div>
  );
}
