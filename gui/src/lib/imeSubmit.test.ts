import { describe, it, expect, vi } from 'vitest';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { isImeComposing, onSubmitKey } from './imeSubmit';

function ev(
  key: string,
  opts: { isComposing?: boolean; keyCode?: number } = {},
): ReactKeyboardEvent {
  return {
    key,
    keyCode: opts.keyCode ?? 0,
    nativeEvent: { isComposing: opts.isComposing ?? false } as KeyboardEvent,
  } as unknown as ReactKeyboardEvent;
}

describe('isImeComposing', () => {
  it('is false for a plain keydown', () => {
    expect(isImeComposing(ev('Enter'))).toBe(false);
  });

  it('is true when nativeEvent.isComposing is set', () => {
    expect(isImeComposing(ev('Enter', { isComposing: true }))).toBe(true);
  });

  it('is true on keyCode 229, Safari’s composing signal when isComposing is unset', () => {
    expect(isImeComposing(ev('Enter', { keyCode: 229 }))).toBe(true);
  });
});

describe('onSubmitKey', () => {
  it('runs the callback on a plain Enter', () => {
    const onSubmit = vi.fn();
    onSubmitKey(ev('Enter'), onSubmit);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('does not run on the IME composition-commit Enter', () => {
    const onSubmit = vi.fn();
    onSubmitKey(ev('Enter', { isComposing: true }), onSubmit);
    onSubmitKey(ev('Enter', { keyCode: 229 }), onSubmit);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('ignores every other key', () => {
    const onSubmit = vi.fn();
    onSubmitKey(ev('a'), onSubmit);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
