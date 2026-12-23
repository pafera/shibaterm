import { describe, it, expect } from 'vitest';
import {
  SPOTLIGHT_CARD_WIDTH_PX,
  SPOTLIGHT_GAP_PX,
  TOUR_STEPS,
  cardPosition,
  dimRects,
  isSpotlightable,
  type Rect,
} from './spotlight';

const VIEWPORT = { width: 1200, height: 800 };
const sidebar: Rect = { top: 100, left: 0, width: 240, height: 300 };

describe('cardPosition', () => {
  it('sits to the right of the target when there is room', () => {
    const { left, top } = cardPosition(sidebar, VIEWPORT, 160);
    expect(left).toBe(sidebar.left + sidebar.width + SPOTLIGHT_GAP_PX);
    expect(top).toBe(sidebar.top);
  });

  // The card would otherwise run off the right edge of a narrow window.
  it('flips to the left when the right side does not fit', () => {
    const target: Rect = { top: 40, left: 700, width: 400, height: 100 };
    const { left } = cardPosition(target, { width: 1120, height: 800 }, 160);
    expect(left).toBe(700 - SPOTLIGHT_CARD_WIDTH_PX - SPOTLIGHT_GAP_PX);
  });

  it('pins to the left edge when neither side fits', () => {
    const target: Rect = { top: 40, left: 10, width: 200, height: 100 };
    const { left } = cardPosition(target, { width: 400, height: 800 }, 160);
    expect(left).toBe(SPOTLIGHT_GAP_PX);
  });

  // The failure a naive `top: rect.top` produces: a target near the bottom of
  // a long sidebar pushes the card's footer — its buttons — off screen.
  it('never lets the card hang off the bottom', () => {
    const low: Rect = { top: 760, left: 0, width: 240, height: 30 };
    const { top } = cardPosition(low, VIEWPORT, 200);
    expect(top + 200).toBeLessThanOrEqual(VIEWPORT.height);
  });

  it('never lets the card hang off the top', () => {
    const high: Rect = { top: -50, left: 0, width: 240, height: 30 };
    expect(cardPosition(high, VIEWPORT, 160).top).toBe(SPOTLIGHT_GAP_PX);
  });
});

describe('dimRects', () => {
  it('covers the viewport except the target', () => {
    const rects = dimRects(sidebar, VIEWPORT);
    const covered = rects.reduce((sum, r) => sum + r.width * r.height, 0);
    const viewportArea = VIEWPORT.width * VIEWPORT.height;
    expect(covered).toBe(viewportArea - sidebar.width * sidebar.height);
  });

  it('leaves no negative rectangle for a target flush against an edge', () => {
    const flush: Rect = { top: 0, left: 0, width: VIEWPORT.width, height: VIEWPORT.height };
    for (const r of dimRects(flush, VIEWPORT)) {
      expect(r.width).toBeGreaterThanOrEqual(0);
      expect(r.height).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('isSpotlightable', () => {
  // An empty session list is present but collapsed.
  it('rejects a missing or collapsed target', () => {
    expect(isSpotlightable(null)).toBe(false);
    expect(isSpotlightable({ top: 10, left: 10, width: 0, height: 40 })).toBe(false);
    expect(isSpotlightable({ top: 10, left: 10, width: 40, height: 0 })).toBe(false);
  });

  it('accepts a measured target', () => {
    expect(isSpotlightable(sidebar)).toBe(true);
  });
});

describe('TOUR_STEPS', () => {
  // Each step names a `data-tour` value; a typo here is a step that silently
  // centres itself with nothing highlighted.
  it('is short, and every step names a distinct target', () => {
    expect(TOUR_STEPS.length).toBeGreaterThan(1);
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(3);
    const targets = TOUR_STEPS.map((s) => s.target);
    expect(new Set(targets).size).toBe(targets.length);
    for (const step of TOUR_STEPS) {
      expect(step.target).toMatch(/^[a-z-]+$/);
      expect(step.title).not.toBe('');
      expect(step.body).not.toBe('');
    }
  });
});
