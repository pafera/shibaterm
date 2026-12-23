import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import {
  SPOTLIGHT_CARD_WIDTH_PX,
  TOUR_STEPS,
  cardPosition,
  dimRects,
  isSpotlightable,
  type Rect,
} from '../lib/spotlight';
import styles from './SpotlightTour.module.css';

/**
 * A short tour that points at the real UI.
 *
 * `StartupTutorial` is a polished document — inline SVG mockups of the tab bar
 * and the new-session form, four sections of prose — and it is read, not done:
 * a picture of a button teaches nothing about where that button is on this
 * window, at this sidebar width, with this project list. This measures the
 * live elements (`data-tour`) and dims everything else.
 *
 * The dimming is four rectangles *around* the target, not an overlay with a
 * hole, so the spotlit control stays clickable — a tour that disables the
 * thing it is pointing at is a slideshow with extra steps. Escape ends it,
 * like every other dismissible surface.
 *
 * Complements the tutorial rather than replacing it: this says where, the
 * tutorial says what. Both are reachable from the palette and the Help menu.
 */
export default function SpotlightTour({ onClose }: { onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardHeight, setCardHeight] = useState(160);
  const [viewport, setViewport] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const cardRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useModalDismiss(onClose);

  const step = TOUR_STEPS[index];

  // Measured in a layout effect, not on render: the card's own height feeds
  // its placement, and reading it after paint would show one frame in the
  // wrong spot on every step.
  useLayoutEffect(() => {
    const target = document.querySelector<HTMLElement>(`[data-tour="${step.target}"]`);
    const measured = target?.getBoundingClientRect() ?? null;
    setRect(
      measured && {
        top: measured.top,
        left: measured.left,
        width: measured.width,
        height: measured.height,
      },
    );
    if (cardRef.current) setCardHeight(cardRef.current.getBoundingClientRect().height);
  }, [step, viewport]);

  // The sidebar is resizable and the window is not fixed, so a tour that
  // measured once would drift off its target the first time either changed.
  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const next = useCallback(() => {
    setIndex((i) => {
      if (i + 1 >= TOUR_STEPS.length) {
        onClose();
        return i;
      }
      return i + 1;
    });
  }, [onClose]);

  const dim = useMemo(
    () => (isSpotlightable(rect) ? dimRects(rect, viewport) : []),
    [rect, viewport],
  );
  const card = isSpotlightable(rect)
    ? cardPosition(rect, viewport, cardHeight)
    : // Centred when the step's target is missing or collapsed: the copy is
      // still worth showing, and a card pinned to a 0×0 rect lands in the corner.
      {
        top: Math.max(12, viewport.height / 2 - cardHeight / 2),
        left: Math.max(12, viewport.width / 2 - SPOTLIGHT_CARD_WIDTH_PX / 2),
      };

  const last = index === TOUR_STEPS.length - 1;

  return (
    <>
      {/* `aria-hidden`, `pointer-events: none`: decoration around the target,
          never a click-catcher — the whole point is that the real control
          underneath still works. */}
      {dim.map((r, i) => (
        <div
          key={i}
          className={styles.dim}
          aria-hidden="true"
          style={{ top: r.top, left: r.left, width: r.width, height: r.height }}
        />
      ))}
      {isSpotlightable(rect) && (
        <div
          className={styles.ring}
          aria-hidden="true"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        // No modal attribute, and no focus trap: the tour is deliberately not
        // modal — the point is that the spotlit control stays clickable and
        // reachable — and `modalContract.test.ts` rightly demands a trap of
        // anything claiming otherwise. Initial focus lands on Next; Tab leaves
        // the card, like any inline panel.
        aria-label={`Tour step ${index + 1} of ${TOUR_STEPS.length}: ${step.title}`}
        className={styles.card}
        style={{ top: card.top, left: card.left, width: SPOTLIGHT_CARD_WIDTH_PX }}
      >
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>{step.title}</span>
          <span className={styles.cardCount}>
            {index + 1}/{TOUR_STEPS.length}
          </span>
        </div>
        <p className={styles.cardBody}>{step.body}</p>
        <div className={styles.cardActions}>
          <button type="button" className={styles.cardSkip} onClick={onClose}>
            Skip
          </button>
          <button
            type="button"
            className={styles.cardBack}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            disabled={index === 0}
          >
            Back
          </button>
          <button type="button" className={styles.cardNext} onClick={next} autoFocus>
            {last ? 'Done' : 'Next'}
          </button>
        </div>
      </div>
    </>
  );
}
