/**
 * The complete keyboard reference — every chord the app responds to, in one list.
 * `SHORTCUT_ACTIONS` is only the rebindable half. Nothing here is a second copy: rebindable
 * rows resolve through `effectiveChord`, sidebar keys and the terminal newline chord are
 * defined here and imported by their handlers, and the two native-menu accelerators are
 * checked against it by `shortcutReference.test.ts`.
 */

import { MAX_TAB_INDEX_CHORD, SHORTCUT_ACTIONS, effectiveChord, formatChord } from './keybindings';
import type { ShortcutActionId, ShortcutOverrides } from './keybindings';

/**
 * The sidebar's bare single-key shortcuts. Defined here and consumed by
 * `useSidebarShortcuts` so the reference cannot drift from the handler.
 */
export const SIDEBAR_KEYS = {
  filter: '/',
  color: 'c',
  resume: 'Enter',
  shell: 't',
} as const;

/**
 * Accelerators owned by the native menu, which AppKit consumes before the webview ever sees a
 * keydown.
 */
export const MENU_ACCELERATORS = {
  settings: 'CmdOrCtrl+,',
  newWindow: 'CmdOrCtrl+Shift+N',
  // The app menu's own Quit item, not the predefined one: `terminate:` skips
  // `ExitRequested`, so the mid-turn confirmation never ran on Cmd+Q.
  quit: 'CmdOrCtrl+Q',
} as const;

/**
 * Substitute `{action_id}` in prose for the chord actually in force, so a
 * rebind can't leave the tutorial teaching a stale keystroke. An unknown id is
 * left verbatim rather than rendered blank — a visible `{typo}` is a bug
 * report, a blank reads as "no such shortcut".
 */
export function renderChords(text: string, overrides: ShortcutOverrides): string {
  return text.replace(/\{([a-z_]+)\}/g, (whole, id: string) => {
    const chord = effectiveChord(id as ShortcutActionId, overrides);
    return chord ? formatChord(chord) : whole;
  });
}

export interface ShortcutRow {
  /** Display form, already formatted for the platform. */
  chord: string;
  label: string;
  description: string;
  /** Present only on rebindable rows; the settings list keys its editor off it. */
  actionId?: ShortcutActionId;
}

export interface ShortcutGroup {
  title: string;
  /** Why this group is not rebindable, when it is not. */
  note?: string;
  rows: ShortcutRow[];
}

/** The two menu accelerators as display strings, rendered rather than hardcoded so a Linux Ctrl modifier shows correctly. */
export const MENU_ACCELERATOR_LABELS: Record<keyof typeof MENU_ACCELERATORS, string> = {
  settings: formatAccelerator(MENU_ACCELERATORS.settings),
  newWindow: formatAccelerator(MENU_ACCELERATORS.newWindow),
  quit: formatAccelerator(MENU_ACCELERATORS.quit),
};

/** Format a menu accelerator (`CmdOrCtrl+,`) the way `formatChord` renders a chord. */
function formatAccelerator(accel: string): string {
  // Menu accelerators use `key` syntax (`,`, `N`), chords use `code` syntax
  // (`Comma`, `KeyN`); translate so both render through one formatter.
  const parts = accel.split('+');
  const key = parts[parts.length - 1];
  const code = key === ',' ? 'Comma' : /^[A-Za-z]$/.test(key) ? `Key${key.toUpperCase()}` : key;
  return formatChord([...parts.slice(0, -1), code].join('+'));
}

/**
 * Every shortcut in the app, grouped, with the user's overrides applied.
 * Rebuilt on each call rather than memoised — rendered only by two on-demand
 * views, so it's cheap to just recompute.
 */
export function shortcutReference(overrides: ShortcutOverrides): ShortcutGroup[] {
  return [
    {
      title: 'Rebindable',
      rows: SHORTCUT_ACTIONS.map((action) => ({
        chord: formatChord(effectiveChord(action.id, overrides)),
        label: action.label,
        description: action.description,
        actionId: action.id,
      })),
    },
    {
      title: 'Tabs by position',
      note: 'Fixed — the digit is the meaning.',
      rows: [
        {
          chord: `${formatChord('CmdOrCtrl+Digit1')}–${MAX_TAB_INDEX_CHORD}`,
          label: 'Switch to tab N',
          description: `Jump straight to the Nth tab in the strip, up to ${MAX_TAB_INDEX_CHORD}.`,
        },
      ],
    },
    {
      title: 'Native menu',
      note: 'Owned by the OS menu bar, so these work before the window has finished loading.',
      rows: [
        {
          chord: formatAccelerator(MENU_ACCELERATORS.settings),
          label: 'Settings',
          description: 'Open the settings drawer.',
        },
        {
          chord: formatAccelerator(MENU_ACCELERATORS.newWindow),
          label: 'New window',
          description: 'Open a second ShibaTerm window with its own tabs.',
        },
      ],
    },
    {
      title: 'Sidebar',
      note: 'No modifier — these fire only when you are not typing into a field.',
      rows: [
        {
          chord: SIDEBAR_KEYS.filter,
          label: 'Filter the sidebar',
          description: 'Focus the filter box. Esc clears it.',
        },
        {
          chord: SIDEBAR_KEYS.resume,
          label: 'Resume the selected session',
          description: 'With a session row selected, open it in a tab.',
        },
        {
          chord: SIDEBAR_KEYS.shell,
          label: 'Shell in the selection',
          description: "Spawn a helper shell in the selected project or session's directory.",
        },
        {
          chord: SIDEBAR_KEYS.color,
          label: 'Tint the selected project',
          description: 'Open the colour picker for the selected project.',
        },
      ],
    },
    {
      title: 'In the terminal',
      note: 'Handled by the focused pane, not the window.',
      rows: [
        {
          chord: `⇧${formatChord('Enter')} / ⌃J`,
          label: 'Literal newline',
          description:
            'Insert a newline inside a prompt instead of submitting it. Turn off in Settings → Appearance.',
        },
      ],
    },
  ];
}
