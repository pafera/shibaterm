import { useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import StartupTutorial from './StartupTutorial';
import styles from './TutorialOverlay.module.css';

/**
 * The tutorial, reachable on purpose.
 *
 * `StartupTutorial` rendered unconditionally inside every empty state and
 * nowhere else: it could not be dismissed, and once a tab was open there was no
 * route back to it. The empty state now gates it behind `dismissed_hints` (see
 * `DetailEmptyState`), which only makes the missing route worse — so this is
 * the way back, from the Help menu and the command palette.
 *
 * A dialog rather than a panel because it covers the terminal area, and a
 * covered terminal that still has focus swallows keystrokes into a PTY the user
 * cannot see. Same reason Overview and Digest trap focus.
 */
export default function TutorialOverlay({
  onClose,
  onStartTour,
}: {
  onClose: () => void;
  /** Hand over to the spotlight tour, which points at the UI this dialog covers. */
  onStartTour: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(ref);
  useModalDismiss(onClose);

  return (
    <>
      <div className={styles.scrim} onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="ShibaTerm tutorial"
        className={styles.panel}
      >
        <div className={styles.header}>
          <span className={styles.title}>ShibaTerm Tutorial</span>
          {/* The document below shows mockups; this points at the real thing.
              Offered here because this dialog is where someone already stuck
              is looking. */}
          <button type="button" onClick={onStartTour} className={styles.tourButton}>
            Show me around
          </button>
          <button
            type="button"
            onClick={onClose}
            className={styles.close}
            aria-label="Close tutorial"
          >
            ×
          </button>
        </div>
        <div className={styles.body}>
          <StartupTutorial />
        </div>
      </div>
    </>
  );
}
