import { describe, expect, it } from 'vitest';

/**
 * `Modal.module.css`'s `.backdrop` is `position: fixed` with a z-index, while
 * `.panel` is unpositioned: pairing them paints the dialog *under* the
 * backdrop, which then swallows every click on it. `.scrim` is the pairing
 * that works for `.panel` (it centres the panel as a child); `.backdrop`
 * belongs with `.anchoredPanel` or something composing it.
 */
const sources = import.meta.glob('../**/*.tsx', { query: '?raw', import: 'default', eager: true });

describe('modal stacking', () => {
  it('never pairs the fixed .backdrop with the unpositioned .panel', () => {
    const offenders = Object.entries(sources)
      .filter(([, src]) => {
        const text = src as string;
        return /styles\.backdrop\b/.test(text) && /styles\.panel\b/.test(text);
      })
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
