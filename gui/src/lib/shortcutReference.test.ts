import { describe, expect, it } from 'vitest';
import { SHORTCUT_ACTIONS, effectiveChord, formatChord } from './keybindings';
import { isLiteralNewlineChord } from './terminalIo';
import { MENU_ACCELERATORS, SIDEBAR_KEYS, shortcutReference } from './shortcutReference';
// Read as text: the menu lives in the webview process.
import menuSpec from '../../../webview/src/wv/menu_spec.shiba?raw';

describe('shortcutReference', () => {
  it('lists every rebindable action, resolved through the overrides', () => {
    const rebindable = shortcutReference({ open_palette: 'CmdOrCtrl+Shift+KeyP' }).find(
      (g) => g.title === 'Rebindable',
    );
    expect(rebindable?.rows).toHaveLength(SHORTCUT_ACTIONS.length);
    const palette = rebindable?.rows.find((r) => r.actionId === 'open_palette');
    expect(palette?.chord).toBe(formatChord('CmdOrCtrl+Shift+KeyP'));
  });

  it('is complete: every action id appears exactly once', () => {
    const ids = shortcutReference({})
      .flatMap((g) => g.rows)
      .map((r) => r.actionId)
      .filter(Boolean);
    expect(new Set(ids).size).toBe(SHORTCUT_ACTIONS.length);
  });

  it('gives every row a chord and a description', () => {
    for (const group of shortcutReference({})) {
      for (const row of group.rows) {
        expect(row.chord, `${group.title} / ${row.label}`).not.toBe('');
        expect(row.description, `${group.title} / ${row.label}`).not.toBe('');
      }
    }
  });

  /**
   * The reference exists to be trusted, so the two chords it cannot import have to be checked
   * rather than assumed. If either moves, this fails with the value to copy.
   */
  it('names the same menu accelerators the native menu installs', () => {
    // Both directions: an accelerator added to the menu and not listed here is
    // the invisible shortcut this reference exists to prevent.
    const installed = [...menuSpec.matchAll(/acc_item\("[^"]+", "[^"]+", "([^"]+)"\)/g)].map(
      (m) => m[1],
    );
    expect(new Set(installed)).toEqual(new Set(Object.values(MENU_ACCELERATORS)));
  });

  it('describes the newline chord the terminal actually matches', () => {
    // The row is prose; these are the events it claims to describe.
    expect(isLiteralNewlineChord({ key: 'Enter', shiftKey: true } as KeyboardEvent)).toBe(true);
    expect(isLiteralNewlineChord({ key: 'j', ctrlKey: true } as KeyboardEvent)).toBe(true);
    expect(isLiteralNewlineChord({ key: 'Enter' } as KeyboardEvent)).toBe(false);
  });

  it('lists the sidebar keys the sidebar handler binds', () => {
    const sidebar = shortcutReference({}).find((g) => g.title === 'Sidebar');
    expect(new Set(sidebar?.rows.map((r) => r.chord))).toEqual(
      new Set(Object.values(SIDEBAR_KEYS)),
    );
  });

  it('resolves an unbound action to its shipped default', () => {
    const row = shortcutReference({})
      .flatMap((g) => g.rows)
      .find((r) => r.actionId === 'toggle_sidebar');
    expect(row?.chord).toBe(formatChord(effectiveChord('toggle_sidebar', {})));
  });
});
