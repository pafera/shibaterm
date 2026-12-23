import { Terminal } from '@xterm/xterm';
import type { IBufferRange, ITheme } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import type { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { openUrl } from '@tauri-apps/plugin-opener';
import type { AppearanceConfig } from '../types';
import { isSafeTerminalLink } from './terminalLinks';
import { logDiagnostic, logRejection } from './diagnosticLog';
import { scrollbackLines } from './scrollback';
import { ensureUsableFontMetrics } from './fontMetrics';
import { effectiveFontFamily } from './fonts';

export { scrollbackLines };

export interface TerminalInstance {
  terminal: Terminal;
  fitAddon: FitAddon;
  /**
   * Load the search addon into this terminal, or hand back the one already
   * loaded. `null` if disposed or the chunk fails to load. Deferred (unlike
   * everything else here) because it's not needed until Cmd+F, and loading it
   * eagerly meant parsing it on the main thread of every window at startup.
   */
  loadSearchAddon(): Promise<SearchAddon | null>;
  /** Tear down the terminal and everything loaded into it. */
  dispose(): void;
}

/** What a click on a terminal-emitted link is currently allowed to do. */
export interface TerminalLinkPermissions {
  /** Master switch — off refuses every link regardless of scheme. */
  linksEnabled: boolean;
  /** Widen the scheme allowlist to `file://` while links are enabled. */
  allowFileLinks: boolean;
}

const DEFAULT_LINK_PERMISSIONS: TerminalLinkPermissions = {
  linksEnabled: true,
  allowFileLinks: false,
};

/**
 * Ask before opening an OSC 8 hyperlink whose displayed text differs from
 * the URI it actually targets — `https://github.com/…` on screen,
 * `https://evil.example` underneath. Never `window.confirm`: there is no
 * native dialog under WKWebView, and it would block the one JS thread the
 * link handler runs on. See `Osc52ConfirmModal` for the same constraint on
 * the clipboard-write path.
 */
export type ConfirmMismatchedLink = (displayText: string, uri: string) => Promise<boolean>;

export interface TerminalInstanceOptions {
  appearance: AppearanceConfig;
  /**
   * Seeds the first paint so it doesn't flash xterm's default colours; the
   * OSC write in `TerminalTab` is the source-of-truth mechanism.
   */
  theme: ITheme;
  onSearchResults: (results: { index: number; count: number }) => void;
  /**
   * Read live (settings change takes effect on the pane's next click, no
   * remount). Defaults to the safest fixed permissions for callers that don't
   * wire `[terminal_permissions]` through (e.g. tests).
   */
  linkPermissions?: () => TerminalLinkPermissions;
  /**
   * Defaults to "allow" so a caller that doesn't wire this (tests) keeps
   * today's behaviour; `TerminalTab` wires a real in-app confirm. Only asked
   * for an OSC 8 link — `WebLinksAddon`'s auto-detected links display the URI
   * itself, so there is nothing to compare.
   */
  confirmMismatchedLink?: ConfirmMismatchedLink;
}

/**
 * xterm's foreground/background auto-adjust floor. A theme whose ANSI colour
 * sits close to its background (the `brightBlack` on Nord/Ember/Ocean, a light
 * theme's `white`) is nudged toward the background's opposite until it clears
 * this — 3 is the WCAG large-text floor. Left unset, xterm defaults to 1,
 * which lets dim CLI output vanish into the background.
 */
export const TERMINAL_MIN_CONTRAST_RATIO = 3;

/**
 * Construct an xterm instance, load the addons every pane needs, and open it
 * into `container`. Pure construction only — no registry, no PTY, no replay —
 * so `TerminalTab`'s mount effect keeps just the order-sensitive steps.
 * Returns the addons rather than hiding them: `fit` and `search` both outlive
 * this call, driven by the container observer and search bar respectively.
 */
export function createTerminalInstance(
  container: HTMLElement,
  {
    appearance,
    theme,
    onSearchResults,
    linkPermissions,
    confirmMismatchedLink,
  }: TerminalInstanceOptions,
): TerminalInstance {
  const getLinkPermissions = linkPermissions ?? (() => DEFAULT_LINK_PERMISSIONS);
  const confirmMismatch = confirmMismatchedLink ?? (() => Promise.resolve(true));
  const handleLink = (event: MouseEvent, uri: string): void =>
    openTerminalLink(event, uri, getLinkPermissions());

  // Set only while the pointer is over an OSC 8 link, so the browser's own
  // tooltip is the preview xterm's own default handler has and this one
  // otherwise wouldn't — a link's underlying URI is invisible until clicked
  // without it.
  const showLinkPreview = (uri: string): void => {
    container.title = uri;
  };
  const clearLinkPreview = (): void => {
    container.title = '';
  };

  // Referencing `terminal` here is safe despite the `const` below not having
  // run yet: xterm only calls `activate`/`hover` later, by which point
  // construction has finished — the same self-reference `getLinkPermissions`
  // above relies on.
  const activateOsc8Link = (event: MouseEvent, uri: string, range: IBufferRange): void => {
    const displayText = linkDisplayText(terminal, range);
    // Only OSC 8 carries a displayed text independent of its target;
    // `WebLinksAddon`'s auto-detected links always display the URI itself,
    // so this confirm is wired here only, not into `handleLink` below.
    if (displayText && displayText !== uri && wrappedToken(terminal, range, displayText) !== uri) {
      void confirmMismatch(displayText, uri).then((allowed) => {
        if (allowed) openTerminalLink(event, uri, getLinkPermissions());
      });
      return;
    }
    openTerminalLink(event, uri, getLinkPermissions());
  };

  // Before construction: xterm picks its cell-measuring strategy per Terminal.
  ensureUsableFontMetrics();
  const terminal = new Terminal({
    // The unicode-11 width table is a proposed API; loading the addon needs
    // this flag, and nothing else here uses one.
    allowProposedApi: true,
    theme,
    // A theme whose ANSI colour sits close to its background (the `brightBlack`
    // on Nord/Ember/Ocean, a light theme's `white`) is nudged toward the
    // background's opposite until it clears this — dim CLI output stays legible
    // without re-tinting the palette, which would change what the output means.
    // A config loaded before this field existed has no value, so the constant
    // stands in rather than leaving xterm's legibility-hostile default of 1.
    minimumContrastRatio: appearance.minimum_contrast_ratio ?? TERMINAL_MIN_CONTRAST_RATIO,
    fontFamily: effectiveFontFamily(appearance.font_family),
    fontSize: appearance.font_size,
    cursorStyle: appearance.cursor_style,
    cursorBlink: appearance.cursor_blink,
    scrollback: scrollbackLines(appearance.scrollback_lines),
    // Option as Meta, or Option for typing `∫`/`ƒ`. A setting because both
    // answers are wanted by someone: shells want the Meta chords, a user
    // writing prose wants the characters.
    macOptionIsMeta: appearance.option_as_meta,
    // Kept on regardless: with Option-as-Meta on, an app in mouse-reporting
    // mode would otherwise swallow Option-drag before xterm can select.
    macOptionClickForcesSelection: true,
    // Off unless the user asks.
    screenReaderMode: appearance.screen_reader_mode,
    // xterm's own default OSC-8-hyperlink handler calls `window.open(uri)`
    // directly, bypassing `handleLink`'s scheme check entirely — the guard
    // below only ever covered `WebLinksAddon`'s auto-detected plain-text
    // URLs, not an explicit OSC 8 link naming an arbitrary target. `hover`
    // previews the real URI and `activate` confirms when the displayed text
    // lies about it — xterm's own default handler (a native `confirm()`,
    // absent under WKWebView) did both; replacing it with `handleLink` alone
    // dropped both along with the scheme check.
    linkHandler: {
      activate: activateOsc8Link,
      hover: (_event, uri) => showLinkPreview(uri),
      leave: () => clearLinkPreview(),
    },
  });

  const fitAddon = new FitAddon();
  terminal.loadAddon(fitAddon);
  // Match the width table Ink/string-width and the backend's vt100 emulator
  // use: xterm's Unicode-6 default counts emoji as one cell, so every emoji a
  // TUI prints shifts the rest of the row and the replayed screen comes back
  // misaligned.
  terminal.loadAddon(new Unicode11Addon());
  terminal.unicode.activeVersion = '11';
  terminal.loadAddon(new WebLinksAddon(handleLink));

  terminal.open(container);

  let disposed = false;
  let searchAddon: SearchAddon | null = null;
  let pending: Promise<SearchAddon | null> | null = null;
  let searchResults: { dispose(): void } | null = null;

  // One in-flight load — without the cached promise a fast Cmd+F/Escape/Cmd+F
  // would attach two addons to the same terminal.
  const loadSearchAddon = (): Promise<SearchAddon | null> => {
    if (searchAddon) return Promise.resolve(searchAddon);
    if (pending) return pending;
    pending = import('@xterm/addon-search')
      .then(({ SearchAddon }) => {
        // The pane can close while the chunk is in flight; loading an addon
        // into a disposed terminal throws.
        if (disposed) return null;
        const addon = new SearchAddon();
        terminal.loadAddon(addon);
        // Fires from the decoration-painting path, including re-runs as live
        // output arrives — keeps the counter honest.
        searchResults = addon.onDidChangeResults(({ resultIndex, resultCount }) =>
          onSearchResults({ index: resultIndex, count: resultCount }),
        );
        searchAddon = addon;
        return addon;
      })
      .catch((e) => {
        logDiagnostic('search_addon_load_failed', { detail: String(e) });
        // Cleared so a later Cmd+F retries rather than being stuck on a
        // rejected promise for the life of the pane.
        pending = null;
        return null;
      });
    return pending;
  };

  return {
    terminal,
    fitAddon,
    loadSearchAddon,
    dispose() {
      disposed = true;
      searchResults?.dispose();
      // Disposing the terminal disposes the addons it loaded.
      terminal.dispose();
    },
  };
}

/**
 * The text actually painted on screen for an OSC 8 link's `range` — what the
 * user sees, as opposed to `uri` (the escape sequence's target), which is all
 * `activate`/`hover` otherwise receive. `range`'s coordinates are 1-based
 * per `IBufferCellPosition`; `getLine`/`translateToString` are 0-based.
 * Empty (never a mismatch) if the buffer can't answer — a link's row can
 * scroll out of the retained buffer, and a mocked `Terminal` in a test has
 * no buffer at all.
 */
function linkDisplayText(terminal: Terminal, range: IBufferRange): string {
  try {
    const buffer = terminal.buffer.active;
    let text = '';
    for (let y = range.start.y; y <= range.end.y; y++) {
      const line = buffer.getLine(y - 1);
      if (!line) continue;
      const startColumn = y === range.start.y ? range.start.x - 1 : 0;
      const endColumn = y === range.end.y ? range.end.x : undefined;
      text += line.translateToString(true, startColumn, endColumn);
    }
    return text;
  } catch {
    return '';
  }
}

/**
 * xterm reports a wrapped link one row at a time: join the rest of the
 * unbroken run across the wrap, so an honest long URL is not flagged.
 */
function wrappedToken(terminal: Terminal, range: IBufferRange, text: string): string {
  const buffer = terminal.buffer.active;
  const row = (y: number) => buffer.getLine(y)?.translateToString(true) ?? '';
  let token = text;
  if (range.start.x === 1) {
    for (let y = range.start.y - 1; buffer.getLine(y)?.isWrapped; y--) {
      const tail = /\S*$/.exec(row(y - 1))?.[0] ?? '';
      token = tail + token;
      if (tail.length < terminal.cols) break;
    }
  }
  if (range.end.x === terminal.cols) {
    for (let y = range.end.y; buffer.getLine(y)?.isWrapped; y++) {
      const head = /^\S*/.exec(row(y))?.[0] ?? '';
      token += head;
      if (head.length < terminal.cols) break;
    }
  }
  return token;
}

/**
 * Open a link clicked in terminal output via tauri-plugin-opener (the
 * addon's default `window.open` handler no-ops or navigates the app window
 * itself in a Tauri webview). Scheme validated first — terminal output is
 * attacker-influenced — as defence-in-depth if the addon's matcher widens
 * beyond HTTP(S); see `isSafeTerminalLink`. Shared by both link surfaces:
 * `WebLinksAddon`'s auto-detected URLs and the `linkHandler` wired to
 * explicit OSC 8 hyperlinks above, so one permissions check governs both.
 */
function openTerminalLink(
  _event: MouseEvent,
  uri: string,
  permissions: TerminalLinkPermissions,
): void {
  if (!permissions.linksEnabled) {
    logDiagnostic('terminal_link_blocked', { uri, reason: 'links_disabled' });
    return;
  }
  if (!isSafeTerminalLink(uri, { allowFile: permissions.allowFileLinks })) {
    logDiagnostic('terminal_link_blocked', { uri });
    return;
  }
  openUrl(uri).catch(logRejection('open_terminal_link', { uri }));
}
