/**
 * Chord model behind the global keyboard shortcuts and the SHORTCUTS section
 * of the settings panel.
 *
 * A chord is a canonical string: modifiers in fixed order, then a
 * `KeyboardEvent.code` — e.g. `CmdOrCtrl+Shift+KeyM`. Every modifier is always
 * encoded (exact string match, so `Cmd+K` and `Cmd+Shift+K` can't collide),
 * and `code` (not `key`) is used so a chord fires on the same physical key
 * under any keyboard layout. `CmdOrCtrl` resolves to `metaKey || ctrlKey` at
 * match time, so one config file is portable across platforms.
 */

/** Ids are persisted in `config.toml` under `[shortcuts]` — never rename one. */
export type ShortcutActionId =
  | 'open_palette'
  | 'new_shell_tab'
  | 'close_tab'
  | 'reopen_closed_tab'
  | 'find_in_terminal'
  | 'split_pane_right'
  | 'split_pane_down'
  | 'focus_next_pane'
  | 'focus_prev_pane'
  | 'unsplit_panes'
  | 'zoom_pane'
  | 'toggle_broadcast_input'
  | 'toggle_overview'
  | 'next_waiting'
  | 'toggle_mission_control'
  | 'new_session'
  | 'next_tab'
  | 'prev_tab'
  | 'toggle_sidebar'
  | 'toggle_digest'
  | 'toggle_trends'
  | 'search_history'
  | 'font_bigger'
  | 'font_smaller'
  | 'font_reset';

export interface ShortcutMeta {
  id: ShortcutActionId;
  label: string;
  description: string;
  defaultChord: string;
  /**
   * Override for `defaultChord` off macOS, for an action whose mac default is
   * a bare `Ctrl+<letter/bracket>` a terminal reads as a control code (EOF,
   * kill-line, delete-word, forward-char, Escape, …). Terminals never
   * special-case Shift-augmented combos, so adding Shift is what frees the
   * bare chord for xterm. Omit when the mac default already carries Shift or
   * another modifier — those never collided.
   */
  defaultChordNonMac?: string;
}

/**
 * Every rebindable action, in settings-panel order. Limited to chords actually
 * dispatched by `useGlobalShortcuts` — adding a row means adding its `case` to
 * the dispatch switch in the same commit.
 */
export const SHORTCUT_ACTIONS: readonly ShortcutMeta[] = [
  {
    id: 'open_palette',
    label: 'Command palette',
    description: 'Jump to any tab, session, project, or command',
    defaultChord: 'CmdOrCtrl+KeyK',
    defaultChordNonMac: 'CmdOrCtrl+Shift+KeyK', // bare Ctrl+K is readline kill-line
  },
  {
    id: 'new_session',
    label: 'New session',
    description: 'Open the New Session picker to start an AI tool',
    defaultChord: 'CmdOrCtrl+KeyN',
    defaultChordNonMac: 'CmdOrCtrl+Shift+KeyN', // bare Ctrl+N is readline next-history
  },
  {
    id: 'new_shell_tab',
    label: 'New shell tab',
    description: 'Open a shell immediately, skipping the New Session picker',
    defaultChord: 'CmdOrCtrl+KeyT',
    // bare Ctrl+T is readline transpose-chars; Shift+T is taken by toggle_trends.
    defaultChordNonMac: 'CmdOrCtrl+Shift+KeyS',
  },
  {
    id: 'close_tab',
    label: 'Close tab',
    description: 'Close the focused tab',
    defaultChord: 'CmdOrCtrl+KeyW',
    defaultChordNonMac: 'CmdOrCtrl+Shift+KeyW', // bare Ctrl+W is readline delete-word
  },
  {
    id: 'reopen_closed_tab',
    label: 'Reopen closed tab',
    description: 'Bring back the last session tab you closed, resuming it if it ended',
    // Cmd+Shift+T is Trends; Cmd+Alt+T is the browser's reopen chord with the
    // Alt that keeps it off Trends' Shift.
    defaultChord: 'CmdOrCtrl+Alt+KeyT',
  },
  {
    id: 'next_tab',
    label: 'Next tab',
    description: 'Move to the next tab in the strip, wrapping at the end',
    defaultChord: 'CmdOrCtrl+Shift+BracketRight',
  },
  {
    id: 'prev_tab',
    label: 'Previous tab',
    description: 'Move to the previous tab in the strip, wrapping at the start',
    defaultChord: 'CmdOrCtrl+Shift+BracketLeft',
  },
  {
    id: 'find_in_terminal',
    label: 'Find in terminal',
    description: "Search the focused tab's scrollback",
    defaultChord: 'CmdOrCtrl+KeyF',
    // bare Ctrl+F is readline forward-char; Shift+F is taken by search_history.
    defaultChordNonMac: 'CmdOrCtrl+Shift+Slash',
  },
  {
    id: 'search_history',
    label: 'Search history',
    description: 'Search every session ever recorded, not just this one',
    defaultChord: 'CmdOrCtrl+Shift+KeyF',
  },
  {
    id: 'split_pane_right',
    label: 'Split right',
    description: 'Show another tab beside this one',
    defaultChord: 'CmdOrCtrl+KeyD',
    // bare Ctrl+D is EOF; Shift+D is taken by split_pane_down.
    defaultChordNonMac: 'CmdOrCtrl+Shift+KeyR',
  },
  {
    id: 'split_pane_down',
    label: 'Split down',
    description: 'Show another tab below this one',
    defaultChord: 'CmdOrCtrl+Shift+KeyD',
  },
  {
    id: 'focus_next_pane',
    label: 'Next pane',
    description: 'Move the keyboard to the next pane in the split',
    defaultChord: 'CmdOrCtrl+BracketRight',
    // bare Ctrl+] is Escape; Shift+BracketRight is taken by next_tab.
    defaultChordNonMac: 'CmdOrCtrl+Shift+Period',
  },
  {
    id: 'focus_prev_pane',
    label: 'Previous pane',
    description: 'Move the keyboard to the previous pane in the split',
    defaultChord: 'CmdOrCtrl+BracketLeft',
    // bare Ctrl+[ is Escape; Shift+BracketLeft is taken by prev_tab.
    defaultChordNonMac: 'CmdOrCtrl+Shift+Comma',
  },
  {
    id: 'unsplit_panes',
    label: 'Unsplit',
    description: 'Collapse the split back to the focused pane',
    // Not ⌘⌥D: macOS owns that as the Dock hide/show chord, so it never
    // reached the webview and the shortcut silently did nothing.
    defaultChord: 'CmdOrCtrl+Alt+KeyU',
  },
  {
    id: 'zoom_pane',
    label: 'Zoom pane',
    description: 'Fill the terminal area with the focused pane, without losing the split',
    defaultChord: 'CmdOrCtrl+Alt+KeyZ',
  },
  {
    id: 'toggle_broadcast_input',
    label: 'Broadcast input',
    description: 'Type into every pane of the split at once',
    defaultChord: 'CmdOrCtrl+Shift+KeyB',
  },
  {
    id: 'next_waiting',
    label: 'Next waiting session',
    description: 'Jump to the session waiting longest for input; press again for the next',
    defaultChord: 'CmdOrCtrl+Shift+KeyJ',
  },
  {
    id: 'toggle_overview',
    label: 'Tab overview',
    description: 'Show every open tab as a live grid',
    defaultChord: 'CmdOrCtrl+ArrowUp',
    defaultChordNonMac: 'CmdOrCtrl+Shift+ArrowUp', // bare Ctrl+Up scrolls some terminals
  },
  {
    id: 'toggle_mission_control',
    label: 'Mission Control',
    description: 'Show the cross-project session dashboard',
    defaultChord: 'CmdOrCtrl+Shift+KeyM',
  },
  {
    id: 'toggle_digest',
    label: 'Digest',
    description: 'Show what happened across projects over a time window',
    defaultChord: 'CmdOrCtrl+Shift+KeyG',
  },
  {
    id: 'toggle_trends',
    label: 'Trends',
    description: "Open the digest's charts directly",
    defaultChord: 'CmdOrCtrl+Shift+KeyT',
  },
  {
    id: 'toggle_sidebar',
    label: 'Toggle sidebar',
    description: 'Collapse the sidebar to reclaim the width, or bring it back',
    defaultChord: 'CmdOrCtrl+KeyB',
    // bare Ctrl+B is readline backward-char; Shift+B is taken by toggle_broadcast_input.
    defaultChordNonMac: 'CmdOrCtrl+Shift+Backslash',
  },
  {
    id: 'font_bigger',
    label: 'Bigger terminal text',
    description: 'Increase the terminal font size',
    defaultChord: 'CmdOrCtrl+Equal',
  },
  {
    id: 'font_smaller',
    label: 'Smaller terminal text',
    description: 'Decrease the terminal font size',
    defaultChord: 'CmdOrCtrl+Minus',
  },
  {
    id: 'font_reset',
    label: 'Reset terminal text size',
    description: 'Restore the default terminal font size',
    defaultChord: 'CmdOrCtrl+Digit0',
  },
] as const;

/** Overrides only: an id absent from the record uses its `defaultChord`. */
export type ShortcutOverrides = Partial<Record<ShortcutActionId, string>>;

/** Highest tab position `Cmd+<digit>` can reach. */
export const MAX_TAB_INDEX_CHORD = 9;

/**
 * `Cmd+1` … `Cmd+9` on macOS, `Ctrl+Shift+1` … `Ctrl+Shift+9` elsewhere → a
 * 1-based tab position, or `null` for anything else.
 *
 * Not in `SHORTCUT_ACTIONS`: the digit is the meaning, not a rebindable
 * preference. Uses `code`, not `key`, so the digits stay put across layouts.
 *
 * Shift is required off macOS so bare `Ctrl+<digit>` — unclaimed by any
 * terminal control code, but still not this app's to take — reaches xterm.
 */
export function tabIndexFromEvent(
  e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): number | null {
  const mac = isMac();
  const primary = mac ? e.metaKey : e.ctrlKey;
  const otherMod = mac ? e.ctrlKey : e.metaKey;
  if (!primary || otherMod || e.altKey) return null;
  const needsShift = !mac;
  if (e.shiftKey !== needsShift) return null;
  const match = /^Digit([1-9])$/.exec(e.code);
  return match ? Number(match[1]) : null;
}

/**
 * Chords we refuse to bind, with the reason shown to the user.
 *
 * Owned by the native macOS menu or by AppKit itself; both consume them before WKWebView ever
 * dispatches a `keydown`, so binding one would do nothing. The system-owned chords (hide,
 * minimise, Spotlight, window cycle) never reach the webview either — refusing them here is
 * what stops the recorder from accepting a chord that can never fire.
 */
const RESERVED: Record<string, string> = {
  'CmdOrCtrl+KeyC': 'copy',
  'CmdOrCtrl+KeyV': 'paste',
  'CmdOrCtrl+KeyX': 'cut',
  'CmdOrCtrl+KeyA': 'select all',
  'CmdOrCtrl+KeyZ': 'undo',
  'CmdOrCtrl+Shift+KeyZ': 'redo',
  'CmdOrCtrl+KeyQ': 'quit',
  'CmdOrCtrl+Comma': 'the Settings menu item',
  'CmdOrCtrl+KeyH': 'hiding the app',
  'CmdOrCtrl+KeyM': 'minimising the window',
  'CmdOrCtrl+Space': 'Spotlight',
  'CmdOrCtrl+Backquote': 'cycling windows',
};

/** Modifier `code`s, which are never a chord's terminal key on their own. */
const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
]);

/**
 * Serialize a keydown into a chord, or explain why it is not bindable.
 *
 * Returns `null` for a modifier pressed by itself — that is not a rejection,
 * it is the user still assembling the chord, so the recorder keeps waiting.
 */
export function chordFromEvent(
  e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
): { chord: string } | { error: string } | null {
  if (MODIFIER_CODES.has(e.code)) return null;

  // Mandatory: these are window-level chords with no typing-target guard
  // (see useGlobalShortcuts), so a bare/Shift-only binding would fire mid-typing.
  if (!e.metaKey && !e.ctrlKey) {
    return { error: 'Shortcuts must include Cmd or Ctrl' };
  }

  const parts = ['CmdOrCtrl'];
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.code);
  const chord = parts.join('+');

  const reserved = RESERVED[chord];
  if (reserved) {
    return { error: `${formatChord(chord)} is reserved by macOS for ${reserved}` };
  }
  return { chord };
}

/**
 * Does this keydown match `chord`? Exact on every modifier, and `CmdOrCtrl`
 * resolves per platform: Cmd on macOS, Ctrl elsewhere. A chord firing under
 * both modifiers on the same platform is a bug — Ctrl+K on macOS would fire
 * the palette when the terminal was reading Ctrl+K, and on Linux/Windows
 * requiring `metaKey` would leave half the shortcut set dead whenever xterm
 * had focus.
 */
export function chordMatches(
  e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  chord: string | undefined,
): boolean {
  if (!chord) return false;
  const parts = chord.split('+');
  const code = parts[parts.length - 1];
  if (e.code !== code) return false;
  const mods = new Set(parts.slice(0, -1));
  const mac = isMac();
  const cmdOrCtrl = mac ? e.metaKey : e.ctrlKey;
  const otherMod = mac ? e.ctrlKey : e.metaKey;
  if (mods.has('CmdOrCtrl') !== cmdOrCtrl) return false;
  // The "wrong-platform" modifier must not be held either — Ctrl+Cmd+K on
  // macOS is not Cmd+K, and Cmd+Ctrl+K on Linux is not Ctrl+K.
  if (otherMod) return false;
  if (mods.has('Alt') !== e.altKey) return false;
  if (mods.has('Shift') !== e.shiftKey) return false;
  return true;
}

/**
 * Would this keydown fire any bound app shortcut (or the `Cmd/Ctrl+1…9` tab
 * jump)? Used by `TerminalTab` to let those chords through xterm's default
 * key handling so the window-level listener sees them on every platform.
 */
export function matchesAnyShortcut(
  e: Pick<KeyboardEvent, 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  overrides: ShortcutOverrides,
): boolean {
  if (tabIndexFromEvent(e) !== null) return true;
  for (const action of SHORTCUT_ACTIONS) {
    if (chordMatches(e, effectiveChord(action.id, overrides))) return true;
  }
  return false;
}

/** The chord in force for an action: the user's override, else the default. */
export function effectiveChord(id: ShortcutActionId, overrides: ShortcutOverrides): string {
  const override = overrides[id];
  if (override) return override;
  const action = SHORTCUT_ACTIONS.find((a) => a.id === id);
  if (!action) return '';
  return (!isMac() && action.defaultChordNonMac) || action.defaultChord;
}

/**
 * The action another action's candidate chord would collide with, if any.
 * Compares against *effective* chords so a pending override counts.
 */
export function findConflict(
  chord: string,
  recordingId: ShortcutActionId,
  overrides: ShortcutOverrides,
): ShortcutMeta | null {
  return (
    SHORTCUT_ACTIONS.find(
      (a) => a.id !== recordingId && effectiveChord(a.id, overrides) === chord,
    ) ?? null
  );
}

// navigator.platform is deprecated; WKWebView's UA always has "Mac OS X" here.
const isMac = (): boolean => typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent);

const KEY_LABELS: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  Space: 'Space',
  Enter: '↩',
  Backspace: '⌫',
  Escape: 'Esc',
  Tab: '⇥',
};

function labelForCode(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num${code.slice(6)}`;
  return code;
}

/** Human-readable chord for display: `⌘⇧M` on macOS, `Ctrl+Shift+M` elsewhere. */
export function formatChord(chord: string): string {
  if (!chord) return '';
  const parts = chord.split('+');
  const code = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  const key = labelForCode(code);

  if (isMac()) {
    // macOS: glyphs, no separator, Apple's canonical order.
    let out = '';
    if (mods.has('CmdOrCtrl')) out += '⌘';
    if (mods.has('Alt')) out += '⌥';
    if (mods.has('Shift')) out += '⇧';
    return out + key;
  }
  const out: string[] = [];
  if (mods.has('CmdOrCtrl')) out.push('Ctrl');
  if (mods.has('Alt')) out.push('Alt');
  if (mods.has('Shift')) out.push('Shift');
  out.push(key);
  return out.join('+');
}
