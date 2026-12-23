import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { _openDialogCountForTest, useModalDismiss } from './useModalDismiss';

function Dialog({ onClose, enabled = true }: { onClose: () => void; enabled?: boolean }) {
  useModalDismiss(onClose, enabled);
  return null;
}

const escape = () =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

describe('useModalDismiss', () => {
  it('closes the dialog', () => {
    const onClose = vi.fn();
    render(<Dialog onClose={onClose} />);
    escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /// The failure neither propagation trick can prevent: two listeners on
  /// `window` both fire, and `stopImmediatePropagation` stops the ones
  /// registered *after* — the outer dialog silencing the inner one, backwards.
  it('closes only the innermost of two stacked dialogs', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    render(
      <>
        <Dialog onClose={outer} />
        <Dialog onClose={inner} />
      </>,
    );
    escape();
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('hands the key back to the outer dialog once the inner one closes', () => {
    const outer = vi.fn();
    const inner = vi.fn();
    const { rerender } = render(
      <>
        <Dialog onClose={outer} />
        <Dialog onClose={inner} />
      </>,
    );
    rerender(
      <>
        <Dialog onClose={outer} />
      </>,
    );
    escape();
    expect(outer).toHaveBeenCalledTimes(1);
  });

  /// A disabled dialog is not on the stack at all, so a confirmation opened
  /// over one that is mid-operation still answers Escape.
  it('skips a disabled dialog entirely', () => {
    const disabled = vi.fn();
    const enabled = vi.fn();
    render(
      <>
        <Dialog onClose={enabled} />
        <Dialog onClose={disabled} enabled={false} />
      </>,
    );
    escape();
    expect(enabled).toHaveBeenCalledTimes(1);
    expect(disabled).not.toHaveBeenCalled();
  });

  it('ignores every other key', () => {
    const onClose = vi.fn();
    render(<Dialog onClose={onClose} />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  /// The stack is pushed and popped by the hook's own effect, so it cannot
  /// describe a dialog that is not mounted — which is what makes it a
  /// derivation rather than a second source of truth.
  it('leaves nothing behind when every dialog unmounts', () => {
    const before = _openDialogCountForTest();
    const { unmount } = render(<Dialog onClose={() => {}} />);
    expect(_openDialogCountForTest()).toBe(before + 1);
    unmount();
    expect(_openDialogCountForTest()).toBe(before);
  });

  it('reads the newest callback rather than the one it mounted with', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = render(<Dialog onClose={first} />);
    rerender(<Dialog onClose={second} />);
    escape();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
