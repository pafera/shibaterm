import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  SHORTCUT_ACTIONS,
  chordFromEvent,
  chordMatches,
  effectiveChord,
  findConflict,
  formatChord,
  matchesAnyShortcut,
  tabIndexFromEvent,
} from './keybindings';

// Every platform-sensitive function reads `navigator.userAgent`. jsdom's UA is
// neither Mac nor Linux; each test that cares selects the branch explicitly.
const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';
const asPlatform = (userAgent: string) =>
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);

type EventLike = Parameters<typeof chordFromEvent>[0];

function ev(code: string, mods: Partial<Omit<EventLike, 'code'>> = {}): EventLike {
  return {
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  };
}

describe('chordFromEvent', () => {
  it('serializes modifiers in canonical order', () => {
    expect(chordFromEvent(ev('KeyK', { metaKey: true }))).toEqual({ chord: 'CmdOrCtrl+KeyK' });
    expect(chordFromEvent(ev('KeyM', { metaKey: true, shiftKey: true }))).toEqual({
      chord: 'CmdOrCtrl+Shift+KeyM',
    });
    // Alt precedes Shift regardless of which the caller mentions first.
    expect(chordFromEvent(ev('KeyF', { ctrlKey: true, shiftKey: true, altKey: true }))).toEqual({
      chord: 'CmdOrCtrl+Alt+Shift+KeyF',
    });
  });

  it('treats Cmd and Ctrl as the same portable modifier', () => {
    expect(chordFromEvent(ev('KeyT', { metaKey: true }))).toEqual(
      chordFromEvent(ev('KeyT', { ctrlKey: true })),
    );
  });

  it('returns null for a modifier held on its own so recording keeps waiting', () => {
    expect(chordFromEvent(ev('ShiftLeft', { shiftKey: true }))).toBeNull();
    expect(chordFromEvent(ev('MetaLeft', { metaKey: true }))).toBeNull();
  });

  it('rejects chords without Cmd/Ctrl, which would fire while typing', () => {
    expect(chordFromEvent(ev('KeyF'))).toEqual({ error: 'Shortcuts must include Cmd or Ctrl' });
    expect(chordFromEvent(ev('KeyF', { shiftKey: true }))).toEqual({
      error: 'Shortcuts must include Cmd or Ctrl',
    });
  });

  it('rejects chords the native macOS menu consumes before the webview sees them', () => {
    for (const code of ['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyQ', 'Comma']) {
      const result = chordFromEvent(ev(code, { metaKey: true }));
      expect(result).toHaveProperty('error');
    }
    expect(chordFromEvent(ev('KeyZ', { metaKey: true, shiftKey: true }))).toHaveProperty('error');
  });

  it('allows a Shift variant of a reserved chord that is not itself reserved', () => {
    expect(chordFromEvent(ev('KeyC', { metaKey: true, shiftKey: true }))).toEqual({
      chord: 'CmdOrCtrl+Shift+KeyC',
    });
  });

  // macOS/AppKit own these outright (hide, minimise, Spotlight, window cycle),
  // so they never reach the webview — a recorder that accepted one would bind
  // a chord that silently never fires.
  it('rejects chords the system owns before the webview sees them', () => {
    for (const code of ['KeyH', 'KeyM', 'Space', 'Backquote']) {
      expect(chordFromEvent(ev(code, { metaKey: true })), code).toHaveProperty('error');
    }
  });
});

describe('chordMatches', () => {
  afterEach(() => vi.restoreAllMocks());

  it('matches on every modifier exactly (macOS: Cmd is CmdOrCtrl)', () => {
    asPlatform(MAC_UA);
    expect(chordMatches(ev('KeyK', { metaKey: true }), 'CmdOrCtrl+KeyK')).toBe(true);
    // The whole point of encoding Shift: Cmd+Shift+K must NOT trigger Cmd+K.
    expect(chordMatches(ev('KeyK', { metaKey: true, shiftKey: true }), 'CmdOrCtrl+KeyK')).toBe(
      false,
    );
    expect(chordMatches(ev('KeyK', { metaKey: true, altKey: true }), 'CmdOrCtrl+KeyK')).toBe(false);
  });

  it('matches on every modifier exactly (Linux: Ctrl is CmdOrCtrl)', () => {
    asPlatform(LINUX_UA);
    expect(chordMatches(ev('KeyK', { ctrlKey: true }), 'CmdOrCtrl+KeyK')).toBe(true);
    expect(chordMatches(ev('KeyK', { ctrlKey: true, shiftKey: true }), 'CmdOrCtrl+KeyK')).toBe(
      false,
    );
  });

  it('refuses the wrong-platform modifier', () => {
    // Ctrl+K on macOS is what xterm reads as ^K — must NOT fire the palette.
    asPlatform(MAC_UA);
    expect(chordMatches(ev('KeyK', { ctrlKey: true }), 'CmdOrCtrl+KeyK')).toBe(false);
    // Cmd+K on Linux (rare, but a stray Meta press) must NOT fire either.
    asPlatform(LINUX_UA);
    expect(chordMatches(ev('KeyK', { metaKey: true }), 'CmdOrCtrl+KeyK')).toBe(false);
  });

  it('refuses the wrong-platform modifier even when the right one is also held', () => {
    // Ctrl+Cmd+K on macOS is Ctrl+K held with Cmd — not the CmdOrCtrl+K chord.
    asPlatform(MAC_UA);
    expect(chordMatches(ev('KeyK', { metaKey: true, ctrlKey: true }), 'CmdOrCtrl+KeyK')).toBe(
      false,
    );
    asPlatform(LINUX_UA);
    expect(chordMatches(ev('KeyK', { metaKey: true, ctrlKey: true }), 'CmdOrCtrl+KeyK')).toBe(
      false,
    );
  });

  it('matches the Shift chord only when Shift is held', () => {
    asPlatform(MAC_UA);
    expect(
      chordMatches(ev('KeyM', { metaKey: true, shiftKey: true }), 'CmdOrCtrl+Shift+KeyM'),
    ).toBe(true);
    expect(chordMatches(ev('KeyM', { metaKey: true }), 'CmdOrCtrl+Shift+KeyM')).toBe(false);
  });

  it('never matches an unbound action', () => {
    asPlatform(MAC_UA);
    expect(chordMatches(ev('KeyK', { metaKey: true }), undefined)).toBe(false);
    expect(chordMatches(ev('KeyK', { metaKey: true }), '')).toBe(false);
  });

  it('round-trips every recorded chord back to a match', () => {
    asPlatform(MAC_UA);
    const pressed = ev('ArrowUp', { metaKey: true });
    const result = chordFromEvent(pressed);
    expect(result).toHaveProperty('chord');
    expect(chordMatches(pressed, (result as { chord: string }).chord)).toBe(true);
  });
});

describe('matchesAnyShortcut (xterm passthrough predicate)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('matches a bound Cmd chord on macOS', () => {
    asPlatform(MAC_UA);
    expect(matchesAnyShortcut(ev('KeyK', { metaKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyT', { metaKey: true }), {})).toBe(true);
  });

  it('matches a bound Ctrl chord on Linux that has no terminal-code conflict', () => {
    asPlatform(LINUX_UA);
    // unsplit_panes carries Alt already, so its Ctrl+Alt+U isn't a bare
    // Ctrl+letter and needs no non-mac override.
    expect(matchesAnyShortcut(ev('KeyU', { ctrlKey: true, altKey: true }), {})).toBe(true);
  });

  it('matches the Shift-augmented non-mac default for a chord that does conflict', () => {
    asPlatform(LINUX_UA);
    // Bare Ctrl+K/W/F would be eaten by xterm as kill-line/delete-word/
    // forward-char — see the describe block below for the negative case.
    expect(matchesAnyShortcut(ev('KeyK', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyW', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Slash', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
  });

  it('does NOT match Ctrl+letter on macOS — xterm keeps it as a control chord', () => {
    asPlatform(MAC_UA);
    // Ctrl+C is what a user types to send SIGINT — the terminal must keep it.
    // Ctrl+K would be ^K (kill line) inside a program — same reasoning.
    expect(matchesAnyShortcut(ev('KeyC', { ctrlKey: true }), {})).toBe(false);
    expect(matchesAnyShortcut(ev('KeyK', { ctrlKey: true }), {})).toBe(false);
  });

  it('does NOT match plain Ctrl+C on Linux either — no action binds it', () => {
    asPlatform(LINUX_UA);
    // Cmd/Ctrl+C is in RESERVED, so no action maps to it; the terminal keeps
    // it as SIGINT.
    expect(matchesAnyShortcut(ev('KeyC', { ctrlKey: true }), {})).toBe(false);
  });

  it('matches Cmd+digit on macOS and Ctrl+Shift+digit on Linux', () => {
    asPlatform(MAC_UA);
    expect(matchesAnyShortcut(ev('Digit3', { metaKey: true }), {})).toBe(true);
    asPlatform(LINUX_UA);
    expect(matchesAnyShortcut(ev('Digit3', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
  });

  it('respects overrides so a rebound chord still passes through', () => {
    asPlatform(LINUX_UA);
    const overrides = { open_palette: 'CmdOrCtrl+KeyP' };
    expect(matchesAnyShortcut(ev('KeyP', { ctrlKey: true }), overrides)).toBe(true);
    // The old default is now free — xterm can have it back.
    expect(matchesAnyShortcut(ev('KeyK', { ctrlKey: true }), overrides)).toBe(false);
  });
});

describe('matchesAnyShortcut on Linux/Windows leaves terminal control codes alone', () => {
  afterEach(() => vi.restoreAllMocks());

  it('does not claim bare Ctrl+D/W/K/F/[/B/N/T/]/Up or Ctrl+digit — xterm needs them', () => {
    asPlatform(LINUX_UA);
    expect(matchesAnyShortcut(ev('KeyD', { ctrlKey: true }), {})).toBe(false); // EOF
    expect(matchesAnyShortcut(ev('KeyW', { ctrlKey: true }), {})).toBe(false); // delete-word
    expect(matchesAnyShortcut(ev('KeyK', { ctrlKey: true }), {})).toBe(false); // kill-line
    expect(matchesAnyShortcut(ev('KeyF', { ctrlKey: true }), {})).toBe(false); // forward-char
    expect(matchesAnyShortcut(ev('BracketLeft', { ctrlKey: true }), {})).toBe(false); // Escape
    expect(matchesAnyShortcut(ev('KeyB', { ctrlKey: true }), {})).toBe(false); // backward-char
    expect(matchesAnyShortcut(ev('KeyN', { ctrlKey: true }), {})).toBe(false); // next-history
    expect(matchesAnyShortcut(ev('KeyT', { ctrlKey: true }), {})).toBe(false); // transpose-chars
    expect(matchesAnyShortcut(ev('BracketRight', { ctrlKey: true }), {})).toBe(false); // Escape
    expect(matchesAnyShortcut(ev('ArrowUp', { ctrlKey: true }), {})).toBe(false);
    expect(matchesAnyShortcut(ev('Digit1', { ctrlKey: true }), {})).toBe(false);
  });

  it('still reaches the action via its Shift-augmented non-mac default', () => {
    asPlatform(LINUX_UA);
    expect(matchesAnyShortcut(ev('KeyD', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyW', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyK', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Slash', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Comma', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Digit1', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Backslash', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyN', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('KeyS', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Period', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('ArrowUp', { ctrlKey: true, shiftKey: true }), {})).toBe(true);
  });

  it('leaves macOS defaults exactly as before — Cmd only, no Shift required', () => {
    asPlatform(MAC_UA);
    expect(matchesAnyShortcut(ev('KeyD', { metaKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Digit1', { metaKey: true }), {})).toBe(true);
    expect(matchesAnyShortcut(ev('Digit1', { metaKey: true, shiftKey: true }), {})).toBe(false);
  });
});

describe('tabIndexFromEvent', () => {
  afterEach(() => vi.restoreAllMocks());

  it('fires on Cmd+digit on macOS, not Ctrl+digit', () => {
    asPlatform(MAC_UA);
    expect(tabIndexFromEvent(ev('Digit3', { metaKey: true }))).toBe(3);
    expect(tabIndexFromEvent(ev('Digit3', { ctrlKey: true }))).toBeNull();
  });

  it('fires on Ctrl+Shift+digit off macOS, not bare Ctrl+digit', () => {
    asPlatform(LINUX_UA);
    expect(tabIndexFromEvent(ev('Digit3', { ctrlKey: true, shiftKey: true }))).toBe(3);
    expect(tabIndexFromEvent(ev('Digit3', { ctrlKey: true }))).toBeNull();
  });
});

describe('SHORTCUT_ACTIONS', () => {
  it('has no duplicate ids', () => {
    const ids = SHORTCUT_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('does not bind unsplit to the macOS Dock hide/show chord', () => {
    const unsplit = SHORTCUT_ACTIONS.find((a) => a.id === 'unsplit_panes');
    expect(unsplit?.defaultChord).not.toBe('CmdOrCtrl+Alt+KeyD');
  });

  it('ships defaults that do not collide with each other', () => {
    const chords = SHORTCUT_ACTIONS.map((a) => a.defaultChord);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it('ships resolved non-mac defaults that do not collide with each other either', () => {
    const chords = SHORTCUT_ACTIONS.map((a) => a.defaultChordNonMac ?? a.defaultChord);
    expect(new Set(chords).size).toBe(chords.length);
  });

  it('never resolves to a bare Ctrl+letter/bracket/arrow off macOS — xterm reads those as control codes', () => {
    const BARE_CODE = /^(Key[A-Z]|Bracket(Left|Right)|Arrow(Up|Down|Left|Right))$/;
    for (const action of SHORTCUT_ACTIONS) {
      const chord = action.defaultChordNonMac ?? action.defaultChord;
      const parts = chord.split('+');
      const code = parts[parts.length - 1];
      const mods = new Set(parts.slice(0, -1));
      if (BARE_CODE.test(code)) {
        expect(mods.has('Shift') || mods.has('Alt')).toBe(true);
      }
    }
  });

  it('ships defaults that are all bindable under our own rules', () => {
    for (const action of SHORTCUT_ACTIONS) {
      const parts = action.defaultChord.split('+');
      const mods = new Set(parts.slice(0, -1));
      const replay = ev(parts[parts.length - 1], {
        metaKey: mods.has('CmdOrCtrl'),
        altKey: mods.has('Alt'),
        shiftKey: mods.has('Shift'),
      });
      expect(chordFromEvent(replay)).toEqual({ chord: action.defaultChord });
    }
  });
});

describe('effectiveChord', () => {
  afterEach(() => vi.restoreAllMocks());

  it('falls back to the mac default when there is no override', () => {
    asPlatform(MAC_UA);
    expect(effectiveChord('open_palette', {})).toBe('CmdOrCtrl+KeyK');
  });

  it('falls back to the non-mac default off macOS', () => {
    asPlatform(LINUX_UA);
    expect(effectiveChord('open_palette', {})).toBe('CmdOrCtrl+Shift+KeyK');
  });

  it('prefers the override', () => {
    asPlatform(MAC_UA);
    expect(effectiveChord('open_palette', { open_palette: 'CmdOrCtrl+KeyP' })).toBe(
      'CmdOrCtrl+KeyP',
    );
  });
});

describe('findConflict', () => {
  afterEach(() => vi.restoreAllMocks());

  it('finds an action already holding the candidate chord', () => {
    asPlatform(MAC_UA);
    expect(findConflict('CmdOrCtrl+KeyW', 'open_palette', {})?.id).toBe('close_tab');
  });

  it('ignores the action currently being rebound', () => {
    asPlatform(MAC_UA);
    expect(findConflict('CmdOrCtrl+KeyK', 'open_palette', {})).toBeNull();
  });

  it('compares against effective chords, so a pending override counts', () => {
    asPlatform(MAC_UA);
    // close_tab has been moved to Cmd+P, so Cmd+W is free and Cmd+P is taken.
    const overrides = { close_tab: 'CmdOrCtrl+KeyP' };
    expect(findConflict('CmdOrCtrl+KeyW', 'open_palette', overrides)).toBeNull();
    expect(findConflict('CmdOrCtrl+KeyP', 'open_palette', overrides)?.id).toBe('close_tab');
  });
});

describe('formatChord', () => {
  // jsdom's user-agent is neither Mac nor Windows, so each branch is selected
  // explicitly rather than inherited from whatever the test environment claims.
  const asPlatform = (userAgent: string) =>
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  const MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15';
  const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36';

  afterEach(() => vi.restoreAllMocks());

  it('renders macOS glyphs with no separator, in Apple order', () => {
    asPlatform(MAC_UA);
    expect(formatChord('CmdOrCtrl+KeyK')).toBe('⌘K');
    expect(formatChord('CmdOrCtrl+Shift+KeyM')).toBe('⌘⇧M');
    expect(formatChord('CmdOrCtrl+Alt+Shift+KeyF')).toBe('⌘⌥⇧F');
  });

  it('renders Ctrl and plus-separated names off macOS', () => {
    asPlatform(LINUX_UA);
    expect(formatChord('CmdOrCtrl+KeyK')).toBe('Ctrl+K');
    expect(formatChord('CmdOrCtrl+Alt+Shift+KeyF')).toBe('Ctrl+Alt+Shift+F');
  });

  it('renders symbolic and arrow keys, not their code names', () => {
    asPlatform(MAC_UA);
    expect(formatChord('CmdOrCtrl+ArrowUp')).toBe('⌘↑');
    expect(formatChord('CmdOrCtrl+Comma')).toBe('⌘,');
    expect(formatChord('CmdOrCtrl+Digit1')).toBe('⌘1');
    expect(formatChord('CmdOrCtrl+F5')).toBe('⌘F5');
  });

  it('renders nothing for an unbound action', () => {
    expect(formatChord('')).toBe('');
  });
});
