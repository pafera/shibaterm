import { useRef } from 'react';
import type { SessionDiff } from '../../types';
import { copyToClipboard } from '../../lib/clipboard';
import { diffLineKind } from '../../lib/diffLines';
import { useRestoreFocus } from '../../hooks/useRestoreFocus';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useModalDismiss } from '../../hooks/useModalDismiss';
import styles from './SessionDiffViewer.module.css';

/**
 * The cumulative patch a session produced, in a modal over the detail panel.
 *
 * Plain `<pre>`, not the transcript viewer's virtualised window: the backend
 * caps a patch at half a megabyte, and a diff is read by scrolling to a hunk,
 * not jumping between search matches.
 *
 * Colour comes from `diffLineKind`, a pure classifier — testable, unlike a regex buried in render.
 */

interface SessionDiffViewerProps {
  title: string;
  range: string | null;
  diff: SessionDiff;
  onClose: () => void;
}

const KIND_CLASS: Record<ReturnType<typeof diffLineKind>, string> = {
  add: styles.add,
  del: styles.del,
  hunk: styles.hunk,
  meta: styles.meta,
  context: '',
};

export default function SessionDiffViewer({ title, range, diff, onClose }: SessionDiffViewerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Moves focus into the panel on open, keeps Tab inside it, restores focus on close.
  useRestoreFocus();
  useFocusTrap(panelRef);
  useModalDismiss(onClose);

  const lines = diff.patch.split('\n');

  return (
    <>
      {/* Decorative click-catcher, not a control — Escape is the keyboard equivalent. */}
      <div className={styles.scrim} onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Diff for ${title}`}
        tabIndex={-1}
      >
        <div className={styles.header}>
          <span className={styles.headerText}>
            <div className={styles.heading}>{title}</div>
            {range && <div className={styles.subheading}>{range}</div>}
          </span>
          <button
            type="button"
            className={styles.chip}
            onClick={() => {
              copyToClipboard(diff.patch);
            }}
          >
            Copy patch
          </button>
          <button type="button" className={styles.chip} onClick={onClose} aria-label="Close diff">
            ✕
          </button>
        </div>
        <div className={styles.body}>
          <pre className={styles.patch}>
            {lines.map((line, i) => (
              // Index keys: static snapshot, never reordered; a patch line has no other stable identity.
              <div key={i} className={KIND_CLASS[diffLineKind(line)]}>
                {line === '' ? ' ' : line}
              </div>
            ))}
          </pre>
        </div>
        {diff.truncated && (
          <div className={styles.notice}>
            This patch was cut at the size limit — the rest is not shown. Use{' '}
            <code>git diff {range ?? ''}</code> for the whole thing.
          </div>
        )}
      </div>
    </>
  );
}
