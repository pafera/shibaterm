import styles from './Placeholder.module.css';

/**
 * One line standing in for a panel that has nothing to show yet, or nothing
 * to show at all.
 *
 * Rule: **a panel that has a place in the layout says why it's empty; a
 * panel that doesn't apply at all renders nothing.** A session with no git
 * repo has no git panel (the second case — `SessionGitPanel` returns `null`)
 * vs. a git panel whose context hasn't arrived yet (the first).
 *
 * Deliberately not a skeleton with pulsing bars: these panels vary from one
 * row to forty, and a skeleton claims to know the shape of what's coming.
 */
export default function Placeholder({
  state,
  children,
}: {
  /**
   * `loading` reads as "wait"; `empty` reads as "there is nothing". Callers
   * must not use one for the other — that ambiguity is what this exists to
   * remove.
   */
  state: 'loading' | 'empty';
  children: React.ReactNode;
}) {
  return (
    <div
      className={styles.placeholder}
      data-state={state}
      // `status`, not `alert`: this is a progress report, and a screen reader
      // must not interrupt what the user is reading to announce it.
      role="status"
    >
      {children}
    </div>
  );
}
