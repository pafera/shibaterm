import { describe, expect, it, vi } from 'vitest';
import type { KeyboardEvent } from 'react';
import { activateOnKey } from './aria';

/**
 * The helper's entire purpose is a keyboard contract — the one a real
 * `<button>` gets for free — so the contract is what these assert. Without
 * them, `role="button"` on a div is a claim nothing checks: the lint rules in
 * `eslint.config.js` prove the helper was *applied*, not that it still does
 * what applying it is supposed to buy.
 */
function keyEvent(key: string) {
  return {
    key,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent<HTMLElement> & { preventDefault: ReturnType<typeof vi.fn> };
}

describe('activateOnKey', () => {
  it('activates on Enter', () => {
    const handler = vi.fn();
    activateOnKey(handler)(keyEvent('Enter'));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('activates on Space', () => {
    const handler = vi.fn();
    activateOnKey(handler)(keyEvent(' '));
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('preventDefaults Space so the page does not scroll under the activation', () => {
    const event = keyEvent(' ');
    activateOnKey(vi.fn())(event);
    expect(event.preventDefault).toHaveBeenCalled();
  });

  it('ignores every other key, so typing near the control does nothing', () => {
    const handler = vi.fn();
    const event = keyEvent('a');
    activateOnKey(handler)(event);
    activateOnKey(handler)(keyEvent('Tab'));
    activateOnKey(handler)(keyEvent('Escape'));
    expect(handler).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
