import { forwardRef, useId, useRef, useState } from 'react';
import type { ChangeEvent, InputHTMLAttributes, KeyboardEvent } from 'react';
import { operatorSuggestions } from '../lib/transcriptSearchQuery';
import { isImeComposing } from '../lib/imeSubmit';
import { wordAtCaret } from '../lib/wordAtCaret';
import styles from './SearchOperatorInput.module.css';

interface SearchOperatorInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'onChange' | 'onKeyDown'
> {
  value: string;
  onChange: (value: string) => void;
  /**
   * Forwarded only while the suggestion list is closed — while it's open,
   * arrow/Enter/Escape belong to it, not to whatever else the caller wires to
   * this key (the command palette's own item list, in particular).
   */
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  /**
   * Whether the wrapping element grows along its flex container's main
   * axis. Default `true`, right for a row layout sharing space with a
   * close button (`SearchView`); the command palette's column layout wants
   * `false` — its cross-axis stretch already fills the width, and growth
   * along the (vertical) main axis there would fight the results list for
   * height.
   */
  grow?: boolean;
}

/**
 * A text input that offers `key:` operator completions — derived straight
 * from `FILTER_HELP`/`ALL_QUERY_KEYS` in `transcriptSearchQuery.ts`, so a
 * parser key added there is suggested here with no second list to keep in
 * step. Drop-in for a plain `<input>`: same `value`/`onChange`, everything
 * else passed through.
 *
 * `role`/`aria-expanded`/`aria-controls`/`aria-activedescendant` are only
 * ever this component's own while the suggestion list is open; closed, they
 * fall back to whatever the caller passed (the command palette wires its own
 * combobox semantics to its item listbox on the same input).
 */
export default forwardRef<HTMLInputElement, SearchOperatorInputProps>(function SearchOperatorInput(
  { value, onChange, onKeyDown, id, grow = true, ...rest },
  forwardedRef,
) {
  const innerRef = useRef<HTMLInputElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Set once a suggestion is applied or Escape closes the list, so the same
  // word doesn't immediately reopen it until the value changes again.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const listboxId = useId();

  const caret = innerRef.current?.selectionStart ?? value.length;
  const { word, start, end } = wordAtCaret(value, caret);
  const suggestions = dismissedFor === value ? [] : operatorSuggestions(word);
  const open = suggestions.length > 0;
  const clampedIndex = Math.min(activeIndex, suggestions.length - 1);

  const setRef = (node: HTMLInputElement | null) => {
    innerRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  };

  const apply = (token: string) => {
    const next = `${value.slice(0, start)}${token} ${value.slice(end).trimStart()}`;
    setDismissedFor(next);
    onChange(next);
    const pos = start + token.length + 1;
    // The input reflects `next` on the next render; setting selection now
    // would apply to the stale DOM value still on screen.
    requestAnimationFrame(() => innerRef.current?.setSelectionRange(pos, pos));
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    setActiveIndex(0);
    onChange(event.target.value);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // The Enter/Tab that commits an IME composition belongs to the IME, not to
    // the list: applying a suggestion on it would replace the text just
    // committed. Guarded here so the palette's own guarded handler stays the
    // only one that sees a real Enter.
    if (isImeComposing(event)) return;
    if (open) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveIndex((i) => (i + 1) % suggestions.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        apply(suggestions[clampedIndex].token);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissedFor(value);
        return;
      }
    }
    onKeyDown?.(event);
  };

  return (
    <div className={styles.wrap} style={{ flex: grow ? '1 1 auto' : '0 1 auto' }}>
      <input
        {...rest}
        ref={setRef}
        id={id}
        value={value}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        {...(open
          ? {
              role: 'combobox',
              'aria-expanded': true,
              'aria-controls': listboxId,
              'aria-activedescendant': `${listboxId}-${clampedIndex}`,
            }
          : {})}
        aria-autocomplete="list"
      />
      {open && (
        <ul role="listbox" id={listboxId} className={styles.listbox}>
          {suggestions.map((entry, i) => (
            <li
              key={entry.token}
              id={`${listboxId}-${i}`}
              role="option"
              aria-selected={i === clampedIndex}
              className={styles.option}
              onMouseEnter={() => setActiveIndex(i)}
              // mousedown, not click: fires before the input's blur, so the
              // list is still open when `apply` reads `start`/`end`.
              onMouseDown={(event) => {
                event.preventDefault();
                apply(entry.token);
              }}
            >
              <code>{entry.token}</code>
              <span className={styles.means}>{entry.means}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
