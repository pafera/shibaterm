// Ceiling for "unlimited" scrollback (stored as 0). xterm allocates a row
// buffer up to this size, and the LRU mount cap (`mountedTabCap`) only
// bounds how many terminals hold a buffer, not its size — uncapped per-tab
// still multiplies across the mounted set into a memory problem. 25k lines
// covers a very long session while keeping worst-case memory bounded.
export const MAX_SCROLLBACK_LINES = 25_000;

/**
 * Rows of scrollback to give a terminal, from the configured value.
 *
 * Shared by `createTerminalInstance`, the live hot-patch in `TerminalTab`, and
 * the mount cap that bounds the product of the two, so "unlimited" can't mean
 * one thing at mount and another after a settings change.
 *
 * Its own module, not `terminalInstance`: the mount-cap derivation needs only
 * this number, and importing from `terminalInstance` would pull xterm — and
 * its canvas probe — into modules that never build a terminal.
 */
export function scrollbackLines(configured: number): number {
  return configured === 0 ? MAX_SCROLLBACK_LINES : configured;
}
