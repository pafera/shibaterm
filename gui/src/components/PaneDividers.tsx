import { useEffect, useRef, useState } from 'react';
import { useUiStore } from '../stores/ui';
import { SplitDirection, SplitPane, dividerGeometry, resizePanePair } from '../lib/splitPanes';
import styles from './PaneDividers.module.css';

interface PaneDividersProps {
  panes: SplitPane[];
  direction: SplitDirection;
}

/**
 * The draggable seams between split panes.
 *
 * Rendered as siblings of the terminals, not flex gutters — same reason the
 * panes are absolutely positioned: the terminals live in one flat list that
 * must never be re-parented. See `paneGeometry` for the divider-alignment
 * arithmetic.
 *
 * A drag resizes only the pair either side, using the fraction of the
 * container the pointer moved, so the gesture behaves identically at any
 * window size and other panes keep their sizes.
 */
export default function PaneDividers({ panes, direction }: PaneDividersProps) {
  // Only the drag state is tracked here — hover is `:hover` in the stylesheet.
  const [dragging, setDragging] = useState<number | null>(null);
  // Cleanup handle for a drag still in flight when this unmounts (a pane's tab
  // closed mid-drag), so its window listeners cannot outlive the component.
  const endDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => endDragRef.current?.(), []);

  if (panes.length < 2) return null;
  const horizontal = direction === 'row';
  const geometry = dividerGeometry(panes);

  const beginDrag = (index: number, event: React.PointerEvent<HTMLDivElement>) => {
    const container = event.currentTarget.parentElement;
    if (!container) return;
    const bounds = container.getBoundingClientRect();
    const extent = horizontal ? bounds.width : bounds.height;
    if (extent <= 0) return;

    const origin = horizontal ? event.clientX : event.clientY;
    // Resize from the sizes at grab time, not the running result: accumulating
    // per-move deltas would drift once the clamp starts absorbing them.
    const startPanes = panes;
    event.preventDefault();
    setDragging(index);

    const onMove = (moveEvent: PointerEvent) => {
      const now = horizontal ? moveEvent.clientX : moveEvent.clientY;
      const resized = resizePanePair(startPanes, index, (now - origin) / extent);
      useUiStore.getState().setSplitPaneFlex(resized.map((pane) => pane.flex));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      endDragRef.current = null;
      setDragging(null);
    };
    endDragRef.current = onUp;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <>
      {geometry.map(({ offset, size }, index) => {
        return (
          <div
            key={index}
            role="separator"
            aria-orientation={horizontal ? 'vertical' : 'horizontal'}
            aria-label={`Resize pane ${index + 1}`}
            onPointerDown={(event) => beginDrag(index, event)}
            className={styles.divider}
            data-dragging={dragging === index || undefined}
            style={
              horizontal
                ? { top: 0, bottom: 0, left: offset, width: size }
                : { left: 0, right: 0, top: offset, height: size }
            }
          />
        );
      })}
    </>
  );
}
