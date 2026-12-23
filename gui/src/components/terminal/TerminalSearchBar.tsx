import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  RefObject,
} from 'react';
import styles from '../TerminalTab.module.css';

interface TerminalSearchBarProps {
  query: string;
  /** Pre-formatted match counter; empty while there is nothing to report. */
  countLabel: string;
  inputRef: RefObject<HTMLInputElement>;
  onQueryChange: (query: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  onStep: (direction: 'next' | 'previous') => void;
  onClose: () => void;
}

// Suppresses focus-on-mousedown for a bar button, so clicking ↑/↓/× leaves
// keyboard focus in the query input — the bar's entire keyboard contract hangs
// off that input. Doesn't affect Tab order; buttons stay reachable that way.
const keepFocusOnInput = (event: ReactMouseEvent<HTMLButtonElement>) => event.preventDefault();

/**
 * Scrollback search bar, floated over the top-right of its pane. Deliberately
 * narrow: renders what it's given, reports intent upward. Addon, debounce, and
 * match counts live in `useTerminalSearch`.
 */
export default function TerminalSearchBar({
  query,
  countLabel,
  inputRef,
  onQueryChange,
  onKeyDown,
  onStep,
  onClose,
}: TerminalSearchBarProps) {
  return (
    <div role="search" className={styles.searchBar}>
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Find in terminal"
        aria-label="Find in terminal"
        spellCheck={false}
        // Native autofill/autocorrect would rewrite the query out from under the match counts.
        autoComplete="off"
        className={styles.searchInput}
      />
      <span
        // Announced: for a screen-reader user, this is the only feedback that a query matched anything.
        aria-live="polite"
        className={styles.searchCount}
      >
        {countLabel}
      </span>
      <button
        type="button"
        onMouseDown={keepFocusOnInput}
        onClick={() => onStep('previous')}
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        className={styles.searchButton}
      >
        ↑
      </button>
      <button
        type="button"
        onMouseDown={keepFocusOnInput}
        onClick={() => onStep('next')}
        aria-label="Next match"
        title="Next match (Enter)"
        className={styles.searchButton}
      >
        ↓
      </button>
      <button
        type="button"
        onMouseDown={keepFocusOnInput}
        onClick={onClose}
        aria-label="Close search"
        title="Close (Esc)"
        className={styles.searchButton}
      >
        ×
      </button>
    </div>
  );
}
