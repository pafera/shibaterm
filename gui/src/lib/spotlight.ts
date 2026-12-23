/**
 * Geometry for the spotlight tour: which steps have a target on screen, and
 * where the card goes beside it.
 *
 * Split out of the component so the arithmetic — the part that is actually
 * wrong or right — is testable without a layout engine. See
 * `components/SpotlightTour.tsx` for why the tour measures real elements.
 */

/** One step: a target to point at, and what to say about it. */
export interface TourStep {
  /** `data-tour` value of the element to spotlight. */
  target: string;
  title: string;
  body: string;
}

/**
 * The steps, in order.
 *
 * Three, not the tutorial's four sections: this answers "where do I click",
 * which the static tutorial already answers in prose and inline mockups. A
 * fourth step is a fourth Next to press before the app is usable.
 */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    target: 'projects',
    title: 'Start here',
    body: 'Every repository ShibaTerm has seen. Pick one, then press Enter — or use the + in the panel on the right — to start an AI session in it.',
  },
  {
    target: 'sessions',
    title: 'Everything that is running',
    body: 'Live sessions collect here, across every project. The dot is the state: green is working, amber is waiting on you. Click one to jump to its tab.',
  },
  {
    target: 'search',
    title: 'Find it later',
    body: 'Filter this list by name or path. For a session you have forgotten the name of, the command palette searches every transcript you have ever recorded.',
  },
] as const;

/** A measured rectangle in CSS pixels. Same shape `getBoundingClientRect` gives. */
export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** How far the card sits from the spotlit element, and from the viewport edge. */
export const SPOTLIGHT_GAP_PX = 12;

/** The card's fixed width — a tour card that reflows per step reads as three different cards. */
export const SPOTLIGHT_CARD_WIDTH_PX = 300;

/**
 * Where the card goes for a given target.
 *
 * To the right of the target when it fits, otherwise to the left, otherwise
 * pinned to the left edge: the sidebar is on the left in every layout, so the
 * common case is one branch, and the others exist for a window narrower than
 * card + sidebar.
 *
 * Vertically aligned to the target's top, then clamped so the card is never
 * partly off-screen — the failure a naive `top: rect.top` produces for a
 * target near the bottom of a long sidebar.
 */
export function cardPosition(
  target: Rect,
  viewport: { width: number; height: number },
  cardHeight: number,
): { top: number; left: number } {
  const right = target.left + target.width + SPOTLIGHT_GAP_PX;
  const left =
    right + SPOTLIGHT_CARD_WIDTH_PX + SPOTLIGHT_GAP_PX <= viewport.width
      ? right
      : Math.max(SPOTLIGHT_GAP_PX, target.left - SPOTLIGHT_CARD_WIDTH_PX - SPOTLIGHT_GAP_PX);
  const maxTop = Math.max(SPOTLIGHT_GAP_PX, viewport.height - cardHeight - SPOTLIGHT_GAP_PX);
  return { top: Math.min(Math.max(target.top, SPOTLIGHT_GAP_PX), maxTop), left };
}

/**
 * The four dimming rectangles around a spotlit target.
 *
 * Four rects rather than one overlay with a hole: an SVG mask or a huge
 * `box-shadow` would both cover the target with a layer that swallows clicks,
 * and the point of pointing at the real button is that it stays a real button.
 */
export function dimRects(target: Rect, viewport: { width: number; height: number }): Rect[] {
  const bottom = target.top + target.height;
  const right = target.left + target.width;
  return [
    { top: 0, left: 0, width: viewport.width, height: Math.max(0, target.top) },
    {
      top: bottom,
      left: 0,
      width: viewport.width,
      height: Math.max(0, viewport.height - bottom),
    },
    { top: target.top, left: 0, width: Math.max(0, target.left), height: target.height },
    {
      top: target.top,
      left: right,
      width: Math.max(0, viewport.width - right),
      height: target.height,
    },
  ];
}

/**
 * True when a measured target is worth pointing at.
 *
 * A zero-sized rect means the element is present but collapsed — an empty
 * session list, a hidden sidebar — and a spotlight on a 0×0 region is a ring
 * around nothing with a card beside it explaining what is not there.
 */
export function isSpotlightable(rect: Rect | null): rect is Rect {
  return rect !== null && rect.width > 0 && rect.height > 0;
}
