import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * True while an IME composition is in progress, on the keydown that commits it.
 * `nativeEvent.isComposing` is unset on Safari's commit keydown, so `keyCode === 229` (its
 * legacy signal for "this key belongs to the IME") is checked too.
 */
export function isImeComposing(e: ReactKeyboardEvent): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/**
 * Run `onSubmit` on Enter, skipping the keydown that commits an IME
 * composition — that keystroke must confirm the candidate, not submit the
 * field it's typed into.
 */
export function onSubmitKey(e: ReactKeyboardEvent, onSubmit: () => void): void {
  if (e.key !== 'Enter' || isImeComposing(e)) return;
  onSubmit();
}
