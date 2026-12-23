import { describe, expect, it } from 'vitest';

/**
 * `aria-modal="true"` is a promise to assistive technology that everything
 * outside the dialog is inert, and nothing in the platform enforces it: the
 * attribute is inert itself. There is also no `jsx-a11y` rule that can check
 * it, because the behaviour it promises lives in an effect rather than in JSX.
 *
 * So the rule is asserted here instead of stated in prose. Every component that
 * writes `aria-modal` must call `useFocusTrap`, which is what actually cycles
 * Tab within the dialog, moves initial focus into it, and marks the rest of the
 * app `inert`.
 *
 * The specific regression this catches is worse than an accessibility one:
 * dialogs render as siblings *after* the terminal pane and xterm.js puts
 * `tabindex="0"` on its helper textarea, so an untrapped dialog lets one Tab
 * land in the live PTY and every keystroke after it go to the running AI
 * session.
 */

// Read as text rather than imported: this asserts something about the *source*,
// and `import.meta.glob` is what makes that work without Node's `fs` types.
const sources = import.meta.glob('../**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const components = Object.entries(sources).filter(([path]) => !path.endsWith('.test.tsx'));
const dialogs = components.filter(([, text]) => text.includes('aria-modal'));

describe('aria-modal contract', () => {
  it('every component declaring aria-modal traps focus', () => {
    const untrapped = dialogs
      .filter(([, text]) => !text.includes('useFocusTrap('))
      .map(([path]) => path);
    expect(untrapped).toEqual([]);
  });

  /**
   * The other half of the same contract, and the half nothing checked.
   *
   * `useFocusTrap` moves focus *into* the dialog; without `useRestoreFocus`
   * closing it drops focus to `<body>`, so a keyboard user's next Tab starts
   * from the top of the document instead of from the control they opened the
   * dialog with. Three of eleven dialogs did that — Overview, Digest and the
   * transcript viewer, all three of them full-screen overlays, which is the
   * worst case for losing your place.
   */
  it('every component declaring aria-modal restores focus on close', () => {
    const lost = dialogs
      .filter(([, text]) => !text.includes('useRestoreFocus('))
      .map(([path]) => path);
    expect(lost).toEqual([]);
  });

  /**
   * A dialog you cannot dismiss from the keyboard is a trap in the literal
   * sense: focus is held inside it by the contract above. `FanOutModal` had
   * only a scrim click.
   *
   * Either the shared `useModalDismiss` or a hand-rolled Escape handler
   * satisfies this — the point is that a route exists, not which one.
   */
  it('every component declaring aria-modal can be dismissed from the keyboard', () => {
    const trapped = dialogs
      .filter(([, text]) => !text.includes('useModalDismiss(') && !text.includes("'Escape'"))
      .map(([path]) => path);
    expect(trapped).toEqual([]);
  });

  /**
   * And it should be the shared one.
   *
   * Eleven dialogs had five strategies for the same three lines, and the two
   * that tried to handle *stacking* both got it wrong: `stopPropagation` does
   * not separate listeners on one target, and `stopImmediatePropagation` stops
   * the ones registered after — which is the outer dialog silencing the inner
   * one. `useModalDismiss` keeps a stack of open dialogs instead.
   *
   * No exemptions: every dialog, including ones with a widget-level Escape
   * contract of their own (arrows/Enter/group-jumps), also calls the shared
   * hook so a dialog stacked underneath is never the one Escape closes.
   */
  it('uses the shared dismissal hook', () => {
    const handRolled = dialogs
      .filter(([, text]) => !text.includes('useModalDismiss('))
      .map(([path]) => path);
    expect(handRolled).toEqual([]);
  });

  it('finds the dialogs it is meant to be checking', () => {
    // A rename or a glob that silently emptied the scanned set would make the
    // assertions above pass by finding nothing — the failure mode a
    // source-scanning test has and a lint does not.
    expect(dialogs.length).toBeGreaterThanOrEqual(9);
  });
});

/**
 * Same source-scanning approach, for a narrower contract: a validation error
 * shown inline in a form must be announced to a screen reader the moment it
 * appears. `NewSessionModal`, `FanOutModal` and `PromptQueue` rendered a bare
 * `<div>` with none of the 11 other error surfaces' `role="alert"`, so this
 * asserts the shared `ErrorText` (which always sets it) rather than the
 * attribute directly — a future caller reaching for a bare `<div>` again is
 * the regression this exists to catch.
 */
describe('modal validation errors are announced', () => {
  const sitesNeedingErrorText = [
    'NewSessionModal.tsx',
    'FanOutModal.tsx',
    'detail/PromptQueue.tsx',
  ];

  it('renders its validation error through the shared ErrorText', () => {
    const missing = sitesNeedingErrorText.filter((suffix) => {
      const entry = components.find(([path]) => path.endsWith(suffix));
      return !entry || !entry[1].includes('<ErrorText');
    });
    expect(missing).toEqual([]);
  });
});
