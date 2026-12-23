import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DEFAULT_APPEARANCE } from '../types';

type LinkHandler = (event: MouseEvent, uri: string) => void;
type Osc8LinkHandler = (event: MouseEvent, uri: string, range: unknown) => void;

const h = vi.hoisted(() => ({
  /** Constructor options the Terminal was built with. */
  terminalOptions: undefined as undefined | Record<string, unknown>,
  /** The click handler `createTerminalInstance` hands to WebLinksAddon. */
  linkHandler: undefined as undefined | LinkHandler,
  /** Order of the calls whose sequence the caller depends on. */
  calls: [] as string[],
  logged: [] as Record<string, unknown>[],
  openUrlFails: false,
  /**
   * What the mocked buffer's line reports for `translateToString` — the
   * "displayed text" `linkDisplayText` reads. `undefined` makes `getLine`
   * return `undefined` too, the "row scrolled out of the buffer" case.
   */
  bufferLineText: undefined as undefined | string,
}));

// xterm and its addons touch real canvas APIs jsdom doesn't provide. Stub them
// to the surface this module actually calls.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    // `createTerminalInstance` sets the width table; the stub only has to
    // accept the assignment.
    unicode = { activeVersion: '6' };
    // Minimal stand-in for `terminal.buffer.active.getLine(y).translateToString(...)`
    // — enough for `linkDisplayText`, nothing else here reads the buffer.
    buffer = {
      active: {
        getLine: () =>
          h.bufferLineText === undefined
            ? undefined
            : { translateToString: () => h.bufferLineText },
      },
    };
    constructor(options: Record<string, unknown>) {
      h.terminalOptions = options;
    }
    loadAddon() {
      h.calls.push('loadAddon');
    }
    open() {
      h.calls.push('open');
    }
    dispose() {
      h.calls.push('terminal.dispose');
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));
vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    onDidChangeResults() {
      return {
        dispose() {
          h.calls.push('searchResults.dispose');
        },
      };
    }
  },
}));
vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class {
    constructor(handler: LinkHandler) {
      h.linkHandler = handler;
    }
  },
}));
vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn(async () => {
    if (h.openUrlFails) throw new Error('no handler for scheme');
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: { payload: string }) => {
    if (cmd === 'log_diagnostic') h.logged.push(JSON.parse(args.payload));
  }),
}));

import { openUrl } from '@tauri-apps/plugin-opener';
import {
  createTerminalInstance,
  scrollbackLines,
  TERMINAL_MIN_CONTRAST_RATIO,
  type ConfirmMismatchedLink,
} from './terminalInstance';
import { effectiveFontFamily } from './fonts';

const create = (confirmMismatchedLink?: ConfirmMismatchedLink) =>
  createTerminalInstance(document.createElement('div'), {
    appearance: DEFAULT_APPEARANCE,
    theme: { background: '#000' },
    onSearchResults: () => {},
    confirmMismatchedLink,
  });

/** Let the `openUrl` promise's `.catch` run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('scrollbackLines', () => {
  it('maps the "unlimited" sentinel to a real ceiling', () => {
    // xterm allocates a row buffer up to whatever it is given, and an uncapped
    // value multiplies across every mounted tab into a WebContent-memory
    // problem. 0 is the config's way of saying "as much as you can".
    expect(scrollbackLines(0)).toBeGreaterThan(1000);
    expect(Number.isFinite(scrollbackLines(0))).toBe(true);
  });

  it('passes a configured value through unchanged', () => {
    expect(scrollbackLines(500)).toBe(500);
  });
});

describe('createTerminalInstance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.terminalOptions = undefined;
    h.linkHandler = undefined;
    h.calls = [];
    h.logged = [];
    h.openUrlFails = false;
    h.bufferLineText = undefined;
  });

  it('opens into the container only after every eager addon is loaded', () => {
    // The WebGL attach in TerminalTab's mount effect requires an already-opened
    // terminal, and the fit that follows it requires the fit addon — so a
    // caller that gets an instance back must get one that is fully wired.
    //
    // Three, not four: the search addon is fetched on first Cmd+F and so is
    // not part of what a fresh instance carries. See `loadSearchAddon`.
    create();

    expect(h.calls.filter((c) => c === 'loadAddon')).toHaveLength(3);
    expect(h.calls.indexOf('open')).toBe(h.calls.lastIndexOf('loadAddon') + 1);
  });

  it('keeps the search addon out of the launch path until it is asked for', async () => {
    // The reason the chunk is split at all: an addon nothing uses until a
    // keystroke must not be constructed, loaded, or parsed at mount.
    const instance = create();
    expect(h.calls.filter((c) => c === 'loadAddon')).toHaveLength(3);

    const first = await instance.loadSearchAddon();
    expect(first).not.toBeNull();
    expect(h.calls.filter((c) => c === 'loadAddon')).toHaveLength(4);

    // And asking twice attaches once — two addons on one terminal would each
    // paint their own decorations.
    expect(await instance.loadSearchAddon()).toBe(first);
    expect(h.calls.filter((c) => c === 'loadAddon')).toHaveLength(4);
  });

  it('does not load the search addon into a terminal that closed while it loaded', async () => {
    // The pane can close with the chunk in flight, and loading an addon into a
    // disposed terminal throws.
    const instance = create();
    const pending = instance.loadSearchAddon();
    instance.dispose();

    expect(await pending).toBeNull();
    expect(h.calls.filter((c) => c === 'loadAddon')).toHaveLength(3);
  });

  it('seeds the terminal from the appearance config and the effective theme', () => {
    create();

    expect(h.terminalOptions).toMatchObject({
      theme: { background: '#000' },
      fontFamily: effectiveFontFamily(DEFAULT_APPEARANCE.font_family),
      fontSize: DEFAULT_APPEARANCE.font_size,
      scrollback: scrollbackLines(DEFAULT_APPEARANCE.scrollback_lines),
    });
  });

  it('sets a minimum contrast ratio so dim ANSI output stays legible', () => {
    // Without this xterm defaults to 1, letting a theme's brightBlack (or a
    // light theme's white) sit invisible against its background.
    create();
    expect(h.terminalOptions?.minimumContrastRatio).toBe(TERMINAL_MIN_CONTRAST_RATIO);
    expect(TERMINAL_MIN_CONTRAST_RATIO).toBeGreaterThanOrEqual(3);
  });

  it('takes the minimum contrast ratio from the appearance config', () => {
    createTerminalInstance(document.createElement('div'), {
      appearance: { ...DEFAULT_APPEARANCE, minimum_contrast_ratio: 4.5 },
      theme: { background: '#000' },
      onSearchResults: () => {},
    });
    expect(h.terminalOptions?.minimumContrastRatio).toBe(4.5);
  });

  it('falls back to the built-in floor when the config predates the field', () => {
    // A config written before this field existed arrives without it; the
    // constant stands in rather than xterm's legibility-hostile default of 1.
    const legacy = {
      ...DEFAULT_APPEARANCE,
      minimum_contrast_ratio: undefined,
    } as unknown as typeof DEFAULT_APPEARANCE;
    createTerminalInstance(document.createElement('div'), {
      appearance: legacy,
      theme: { background: '#000' },
      onSearchResults: () => {},
    });
    expect(h.terminalOptions?.minimumContrastRatio).toBe(TERMINAL_MIN_CONTRAST_RATIO);
  });

  it('disposes the search subscription before the terminal', async () => {
    // Disposing the terminal disposes its addons, so the reverse order would
    // drop the subscription's dispose onto an already-dead addon.
    const instance = create();
    // There is no subscription until the addon has been asked for.
    await instance.loadSearchAddon();
    instance.dispose();

    expect(h.calls).toEqual(expect.arrayContaining(['searchResults.dispose', 'terminal.dispose']));
    expect(h.calls.indexOf('searchResults.dispose')).toBeLessThan(
      h.calls.indexOf('terminal.dispose'),
    );
  });
});

/**
 * Link clicks are the one path where attacker-influenced terminal output
 * reaches the OS. `openUrl` hands the string straight to the platform, so the
 * scheme check is the whole boundary — and the log line is the only evidence a
 * user's session ever produced a hostile URI.
 */
describe('terminal link handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.linkHandler = undefined;
    h.logged = [];
    h.openUrlFails = false;
    create();
  });

  const click = (uri: string) => h.linkHandler!(new MouseEvent('click'), uri);

  it('opens an http(s) link', () => {
    click('https://example.com/x');

    expect(openUrl).toHaveBeenCalledWith('https://example.com/x');
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'x-shell:rm -rf /'])(
    'refuses %s and records it',
    (uri) => {
      click(uri);

      expect(openUrl).not.toHaveBeenCalled();
      expect(h.logged).toEqual([expect.objectContaining({ event: 'terminal_link_blocked', uri })]);
    },
  );

  it('records a failed open rather than discarding it', async () => {
    // In a shipped WKWebView build a rejection here used to reach console.error
    // and stop there, so "links stopped opening" produced no artefact at all.
    h.openUrlFails = true;

    click('https://example.com/x');
    await settle();

    expect(h.logged).toEqual([
      expect.objectContaining({ event: 'open_terminal_link_failed', uri: 'https://example.com/x' }),
    ]);
  });
});

/**
 * An OSC 8 hyperlink (an explicit escape sequence naming an arbitrary target,
 * unlike `WebLinksAddon`'s auto-detected plain-text URLs) is handled by
 * xterm's own `linkHandler` option, not by the addon. Before this, the option
 * was never set, so xterm's built-in default (`window.open(uri)`) ran instead
 * of `openTerminalLink` — the scheme guard covered auto-detected links but an
 * OSC 8 link to `file://` or a third-party app scheme reached the OS unchecked.
 */
describe('OSC 8 hyperlinks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.terminalOptions = undefined;
    h.logged = [];
    h.bufferLineText = undefined;
  });

  const range = { start: { x: 1, y: 1 }, end: { x: 10, y: 1 } };

  const activate = (uri: string) => {
    const linkHandler = h.terminalOptions?.linkHandler as { activate: Osc8LinkHandler } | undefined;
    linkHandler!.activate(new MouseEvent('click'), uri, range);
  };

  it('wires a linkHandler into the Terminal constructor', () => {
    create();
    expect(h.terminalOptions?.linkHandler).toBeDefined();
  });

  it('runs an OSC 8 hyperlink through the same scheme guard as auto-detected links', () => {
    create();
    activate('https://example.com/x');
    expect(openUrl).toHaveBeenCalledWith('https://example.com/x');
  });

  it('refuses an OSC 8 hyperlink to an unsafe scheme', () => {
    create();
    activate('file:///etc/passwd');
    expect(openUrl).not.toHaveBeenCalled();
    expect(h.logged).toEqual([
      expect.objectContaining({ event: 'terminal_link_blocked', uri: 'file:///etc/passwd' }),
    ]);
  });

  it('opens straight through when the displayed text is the URI itself', async () => {
    h.bufferLineText = 'https://example.com/x';
    create();
    activate('https://example.com/x');
    await settle();
    expect(openUrl).toHaveBeenCalledWith('https://example.com/x');
  });

  it('opens straight through when the buffer cannot report the displayed text', async () => {
    // The link's row scrolled out of the retained buffer — `getLine` returns
    // `undefined`, and `linkDisplayText` falls back to "" rather than
    // throwing or refusing to open a link no confirm could ever show text for.
    h.bufferLineText = undefined;
    create();
    activate('https://example.com/x');
    await settle();
    expect(openUrl).toHaveBeenCalledWith('https://example.com/x');
  });

  it('confirms before opening when the displayed text lies about the target', async () => {
    h.bufferLineText = 'https://github.com/torvalds/linux';
    let asked: [string, string] | undefined;
    const confirm: ConfirmMismatchedLink = (displayText, uri) => {
      asked = [displayText, uri];
      return Promise.resolve(true);
    };
    create(confirm);

    activate('https://evil.example/payload');
    await settle();

    expect(asked).toEqual(['https://github.com/torvalds/linux', 'https://evil.example/payload']);
    expect(openUrl).toHaveBeenCalledWith('https://evil.example/payload');
  });

  it('never opens a mismatched link the confirm denies', async () => {
    h.bufferLineText = 'https://github.com/torvalds/linux';
    create(() => Promise.resolve(false));

    activate('https://evil.example/payload');
    await settle();

    expect(openUrl).not.toHaveBeenCalled();
  });

  it('opens a mismatched link without asking when no confirm is wired', async () => {
    // The default for callers that don't wire `confirmMismatchedLink` (tests
    // above this block, and any future caller that forgets to) — matches
    // today's behaviour rather than silently starting to refuse links.
    h.bufferLineText = 'https://github.com/torvalds/linux';
    create();

    activate('https://evil.example/payload');
    await settle();

    expect(openUrl).toHaveBeenCalledWith('https://evil.example/payload');
  });

  it('previews the real URI on hover and clears it on leave', () => {
    const container = document.createElement('div');
    createTerminalInstance(container, {
      appearance: DEFAULT_APPEARANCE,
      theme: { background: '#000' },
      onSearchResults: () => {},
    });
    const linkHandler = h.terminalOptions?.linkHandler as {
      hover?: (event: MouseEvent, uri: string, range: unknown) => void;
      leave?: (event: MouseEvent, uri: string, range: unknown) => void;
    };

    linkHandler.hover?.(new MouseEvent('mouseover'), 'https://evil.example/payload', range);
    expect(container.title).toBe('https://evil.example/payload');

    linkHandler.leave?.(new MouseEvent('mouseout'), 'https://evil.example/payload', range);
    expect(container.title).toBe('');
  });
});
