import { describe, expect, it, vi } from 'vitest';

const getCurrentWindow = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow }));

const { currentWindowLabel, isMainWindow, MAIN_WINDOW_LABEL } = await import('./appWindow');

describe('currentWindowLabel', () => {
  it('reports the label Tauri gives this window', () => {
    getCurrentWindow.mockReturnValue({ label: 'shiba-2' });
    expect(currentWindowLabel()).toBe('shiba-2');
    expect(isMainWindow()).toBe(false);
  });

  it('falls back to main when there is no Tauri window at all', () => {
    // Outside Tauri — a unit test, a browser dev server. A single-window world
    // is what that actually is, and defaulting to *secondary* would switch off
    // tab restore by rendering an empty app rather than by failing.
    getCurrentWindow.mockImplementation(() => {
      throw new Error('not in a Tauri context');
    });
    expect(currentWindowLabel()).toBe(MAIN_WINDOW_LABEL);
    expect(isMainWindow()).toBe(true);
  });

  it('falls back to main when the window object carries no label', () => {
    // The other shape of "no window identity available": a partial stand-in.
    // Treated identically, because the consequence of guessing wrong is the
    // same silent empty app.
    getCurrentWindow.mockReturnValue({});
    expect(currentWindowLabel()).toBe(MAIN_WINDOW_LABEL);
    expect(isMainWindow()).toBe(true);
  });

  it('recognises the main window', () => {
    getCurrentWindow.mockReturnValue({ label: MAIN_WINDOW_LABEL });
    expect(isMainWindow()).toBe(true);
  });
});
