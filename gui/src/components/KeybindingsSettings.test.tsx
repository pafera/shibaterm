import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import KeybindingsSettings from './KeybindingsSettings';
import { useDomainStore } from '../stores/domain';
import { shortcutReference } from '../lib/shortcutReference';

const shortcuts = () => useDomainStore.getState().shortcuts;

/** Click an action's chord button to enter recording mode. */
function startRecording(label: string) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label} shortcut`) }));
}

/**
 * Dispatch a keydown the way the browser does — on `document.body`, so it
 * travels the real capture/bubble path and the component's capture listener
 * has a chance to stop it. `fireEvent.keyDown(window)` would skip the capture
 * phase at document entirely and prove nothing about the swallow.
 */
function press(code: string, mods: Partial<KeyboardEventInit> = {}) {
  const event = new KeyboardEvent('keydown', {
    code,
    key: mods.key ?? code,
    bubbles: true,
    cancelable: true,
    ...mods,
  });
  // Dispatching by hand rather than via fireEvent means React does not batch
  // the resulting state updates for us.
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

describe('KeybindingsSettings', () => {
  beforeEach(() => {
    useDomainStore.setState({ shortcuts: {} });
    // jsdom reports neither Mac nor Windows, so chords would render as
    // "Ctrl+K". Pin the branch the app actually ships on; `formatChord`'s
    // cross-platform behaviour is covered in `lib/keybindings.test.ts`.
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the shipped default for every action until it is changed', () => {
    render(<KeybindingsSettings />);
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      '⌘K',
    );
    expect(screen.getByRole('button', { name: /^Close tab shortcut/ })).toHaveTextContent('⌘W');
    expect(screen.getByRole('button', { name: /^Mission Control shortcut/ })).toHaveTextContent(
      '⌘⇧M',
    );
  });

  it('records a new chord and stores it as an override', () => {
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      'Press…',
    );

    press('KeyP', { metaKey: true });

    expect(shortcuts()).toEqual({ open_palette: 'CmdOrCtrl+KeyP' });
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      '⌘P',
    );
  });

  // The whole reason recording uses a capture-phase listener: the chords being
  // rebound are live global shortcuts, so pressing one to record it must not
  // also run it.
  it('swallows the keystroke so other listeners never see it', () => {
    const globalListener = vi.fn();
    window.addEventListener('keydown', globalListener);
    try {
      render(<KeybindingsSettings />);
      startRecording('Close tab');

      const event = press('KeyW', { metaKey: true });

      expect(globalListener).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(true);
      expect(shortcuts()).toEqual({ close_tab: 'CmdOrCtrl+KeyW' });
    } finally {
      window.removeEventListener('keydown', globalListener);
    }
  });

  it('stops swallowing once recording ends', () => {
    const globalListener = vi.fn();
    window.addEventListener('keydown', globalListener);
    try {
      render(<KeybindingsSettings />);
      startRecording('Close tab');
      press('KeyW', { metaKey: true });
      press('KeyW', { metaKey: true });
      expect(globalListener).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', globalListener);
    }
  });

  it('keeps waiting while only a modifier is held', () => {
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    press('MetaLeft', { metaKey: true });
    expect(shortcuts()).toEqual({});
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      'Press…',
    );
  });

  it('rejects a chord without Cmd/Ctrl and stays in recording mode', () => {
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    press('KeyP');
    expect(shortcuts()).toEqual({});
    expect(screen.getByText(/must include Cmd or Ctrl/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      'Press…',
    );
    // ...so the next press can just succeed without re-clicking the row.
    press('KeyP', { metaKey: true });
    expect(shortcuts()).toEqual({ open_palette: 'CmdOrCtrl+KeyP' });
  });

  it('rejects a chord already taken by another action, naming it', () => {
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    press('KeyW', { metaKey: true });
    expect(shortcuts()).toEqual({});
    expect(screen.getByText(/already used by "Close tab"/)).toBeInTheDocument();
  });

  it('rejects a chord the native macOS menu owns', () => {
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    press('KeyC', { metaKey: true });
    expect(shortcuts()).toEqual({});
    expect(screen.getByText(/reserved by macOS for copy/)).toBeInTheDocument();
  });

  it('restores the default on Backspace', () => {
    useDomainStore.setState({ shortcuts: { open_palette: 'CmdOrCtrl+KeyP' } });
    render(<KeybindingsSettings />);
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      '⌘P',
    );

    startRecording('Command palette');
    press('Backspace');

    expect(shortcuts()).toEqual({});
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      '⌘K',
    );
  });

  it('cancels on Escape without changing anything', () => {
    useDomainStore.setState({ shortcuts: { open_palette: 'CmdOrCtrl+KeyP' } });
    render(<KeybindingsSettings />);
    startRecording('Command palette');
    press('Escape', { key: 'Escape' });
    expect(shortcuts()).toEqual({ open_palette: 'CmdOrCtrl+KeyP' });
    expect(screen.getByRole('button', { name: /^Command palette shortcut/ })).toHaveTextContent(
      '⌘P',
    );
  });

  // Reset is one write, not one-per-action. shibacode's equivalent fires a
  // separate backend save per row, each a full read-modify-write of the same
  // config file, which race each other for the last word.
  it('clears every override in a single store write', () => {
    useDomainStore.setState({
      shortcuts: { open_palette: 'CmdOrCtrl+KeyP', close_tab: 'CmdOrCtrl+Shift+KeyW' },
    });
    render(<KeybindingsSettings />);

    let writes = 0;
    const unsubscribe = useDomainStore.subscribe((state, prev) => {
      if (state.shortcuts !== prev.shortcuts) writes += 1;
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Reset all shortcuts' }));
    } finally {
      unsubscribe();
    }

    expect(writes).toBe(1);
    expect(shortcuts()).toEqual({});
  });

  it('disables reset when there is nothing to reset', () => {
    render(<KeybindingsSettings />);
    expect(screen.getByRole('button', { name: 'Reset all shortcuts' })).toBeDisabled();
  });

  // A table of *rebindable* actions reads as a table of shortcuts, so the
  // chords that are not rebindable were invisible to anyone who came here to
  // find them.
  it('lists the shortcuts that are not rebindable too', () => {
    render(<KeybindingsSettings />);
    for (const group of shortcutReference({})) {
      for (const row of group.rows) {
        expect(screen.getAllByText(row.label).length, row.label).toBeGreaterThan(0);
      }
    }
  });

  it('renders a fixed chord as text, not as a control', () => {
    render(<KeybindingsSettings />);
    // Nothing happens on click; a control that looks pressable and is not is
    // worse than plain text.
    expect(screen.queryByRole('button', { name: /Switch to tab N/ })).toBeNull();
    expect(screen.getByText('Switch to tab N')).toBeTruthy();
  });
});
