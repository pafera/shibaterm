import { describe, it, expect, vi } from 'vitest';
import { createRef } from 'react';
import { render, screen, fireEvent, createEvent } from '@testing-library/react';

import TerminalSearchBar from './TerminalSearchBar';

/**
 * Press an element the way a browser does.
 *
 * jsdom implements neither half of the real sequence — it never moves focus to
 * the pressed element on `mousedown`, and it never checks `defaultPrevented`
 * before doing so — which is precisely the step these tests are about. Driving
 * it by hand is the only way to observe it; everything downstream (typing
 * refines the query, Enter steps, Escape closes) follows from where focus lands.
 */
function press(el: HTMLElement) {
  const down = createEvent.mouseDown(el, { bubbles: true, cancelable: true });
  fireEvent(el, down);
  if (!down.defaultPrevented) el.focus();
  fireEvent.click(el);
}

function renderBar(query = 'needle') {
  const inputRef = createRef<HTMLInputElement>();
  const onStep = vi.fn();
  const onClose = vi.fn();
  const onQueryChange = vi.fn();
  const onKeyDown = vi.fn();
  render(
    <TerminalSearchBar
      query={query}
      countLabel="1 of 3"
      inputRef={inputRef}
      onQueryChange={onQueryChange}
      onKeyDown={onKeyDown}
      onStep={onStep}
      onClose={onClose}
    />,
  );
  const input = screen.getByRole('textbox', { name: 'Find in terminal' }) as HTMLInputElement;
  // The bar takes focus on open; `useTerminalSearch` does that for real.
  input.focus();
  return { input, onStep, onClose, onQueryChange, onKeyDown };
}

describe('TerminalSearchBar', () => {
  it.each([['Previous match'] as const, ['Next match'] as const, ['Close search'] as const])(
    'leaves the keyboard in the query input after clicking %s',
    (name) => {
      const { input } = renderBar();
      press(screen.getByRole('button', { name }));
      expect(document.activeElement).toBe(input);
    },
  );

  // The consequence the user actually feels: a click on ↓ must not turn the
  // next keystroke into nothing, nor stop Enter from stepping to the match
  // after it.
  it('keeps typing and Enter working after stepping by mouse', () => {
    const { input, onStep, onQueryChange, onKeyDown } = renderBar();

    press(screen.getByRole('button', { name: 'Next match' }));
    expect(onStep).toHaveBeenCalledWith('next');

    fireEvent.change(document.activeElement as HTMLInputElement, { target: { value: 'needles' } });
    expect(onQueryChange).toHaveBeenCalledWith('needles');

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter' });
    expect(onKeyDown).toHaveBeenCalled();
    expect(input).toBe(document.activeElement);
  });

  // Suppressing focus-on-mousedown must not cost the buttons their keyboard
  // reachability: Tab order is unaffected, and a focused button still activates.
  it('still activates its buttons from the keyboard', () => {
    const { onStep, onClose } = renderBar();
    const next = screen.getByRole('button', { name: 'Next match' });
    next.focus();
    expect(document.activeElement).toBe(next);
    // A real <button> synthesises the click from Enter/Space itself; jsdom does
    // not, so fire the click the browser would.
    fireEvent.click(next);
    expect(onStep).toHaveBeenCalledWith('next');
    expect(onClose).not.toHaveBeenCalled();
  });
});
