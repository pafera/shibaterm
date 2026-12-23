import { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useFocusTrap } from './useFocusTrap';

/**
 * A stand-in for the app tree a dialog opens over: a focusable control that
 * must become unreachable, plus a decorative scrim that must NOT (inerting it
 * would delete click-outside-to-dismiss).
 */
function Harness({ open = true }: { open?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, open);
  return (
    <div>
      <button type="button">behind</button>
      {open && (
        <>
          <div data-testid="scrim" aria-hidden="true" />
          <div ref={ref} role="dialog" aria-modal="true">
            <button type="button">first</button>
            <button type="button">last</button>
          </div>
        </>
      )}
    </div>
  );
}

describe('useFocusTrap', () => {
  it('moves initial focus into the dialog', () => {
    render(<Harness />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'first' }));
  });

  it('marks the app behind the dialog inert but leaves the scrim clickable', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'behind' })).toHaveAttribute('inert');
    expect(screen.getByTestId('scrim')).not.toHaveAttribute('inert');
  });

  it('wraps Tab from the last control back to the first', () => {
    render(<Harness />);
    const first = screen.getByRole('button', { name: 'first' });
    const last = screen.getByRole('button', { name: 'last' });
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('wraps Shift+Tab from the first control back to the last', () => {
    render(<Harness />);
    const first = screen.getByRole('button', { name: 'first' });
    const last = screen.getByRole('button', { name: 'last' });
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('leaves an interior Tab to the browser, which cannot escape an inert page', () => {
    render(<Harness />);
    const first = screen.getByRole('button', { name: 'first' });
    fireEvent.keyDown(first, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
  });

  it('releases inert when the dialog unmounts', () => {
    const { rerender } = render(<Harness open />);
    rerender(<Harness open={false} />);
    expect(screen.getByRole('button', { name: 'behind' })).not.toHaveAttribute('inert');
  });
});
