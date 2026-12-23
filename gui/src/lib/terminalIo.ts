import type { Terminal } from '@xterm/xterm';
import { invoke } from '@tauri-apps/api/core';
import { readImage, readText, writeText } from '@tauri-apps/plugin-clipboard-manager';
import { base64ToBytes } from './base64';
import { normalizeSelection } from './clipboardNormalize';
import { notifyError, notifyInfo } from './notifications';
import { copyToClipboard } from './clipboard';
import { logRejection } from './diagnosticLog';
import { normalizePaste, wrapBracketedPaste } from './bracketedPaste';
import { resolveMultilinePaste } from './multilinePaste';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { quoteDroppedPath } from './terminalDrop';
import type { Osc52ClipboardPolicy } from '../types';

/**
 * Bytes-in / bytes-out half of a terminal pane: PTY writes, clipboard
 * copy/paste, and the key handler that implements them.
 *
 * Not React — installed once against a `Terminal` instance and lives as long
 * as that instance does.
 */

// Stateless TextEncoder, shared: this is the per-keystroke input path.
const ENCODER = new TextEncoder();

// Tabs whose last write_pty failed. A dead PTY fails every write (one per
// keystroke), so this caps it to one banner per tab, re-armed by the next
// write that lands.
//
// Module-level, so a tab that closes without a following success leaks its
// id. `pruneWriteFailures(active)` reconciles the set against the live tab
// list; called from `useMountedTabs` when `activeTabs` shrinks.
const reportedWriteFailures = new Set<number>();

/** For tests to observe the leak-guard. */
export function _debugWriteFailureSize(): number {
  return reportedWriteFailures.size;
}

/** Drop entries whose tab is no longer live. */
export function pruneWriteFailures(activeTabIds: readonly number[]): void {
  const live = new Set<number>(activeTabIds);
  for (const id of reportedWriteFailures) {
    if (!live.has(id)) reportedWriteFailures.delete(id);
  }
}

/**
 * Send raw bytes to the PTY.
 *
 * Raw IPC body, not `Array.from(bytes)`: Tauri serialises `Vec<u8>` as JSON
 * numbers, ~4x larger on the wire. Session id rides as a header since a raw
 * body can't carry named args. Mirrors `save_clipboard_image`.
 *
 * A rejection means the keystroke never reached a process; nothing else
 * notices, so it is surfaced here or not at all.
 */
export function writeBytesToPty(tabId: number, bytes: Uint8Array): void {
  void sendBytes(tabId, bytes);
}

export function writeTextToPty(tabId: number, text: string): void {
  writeBytesToPty(tabId, ENCODER.encode(text));
}

/**
 * `writeTextToPty`, but resolves whether the bytes reached a process.
 *
 * For the one caller with something to undo on failure: a queued prompt is
 * removed as it's handed over, so a lost write would take the text with it.
 * Keystrokes don't use this — nothing to redo, and awaiting would serialise
 * typing behind IPC.
 *
 * Never rejects: the banner is already raised inside.
 */
export function deliverTextToPty(tabId: number, text: string): Promise<boolean> {
  return sendBytes(tabId, ENCODER.encode(text));
}

/** The one `write_pty` call site. Resolves true when the bytes were accepted. */
function sendBytes(tabId: number, bytes: Uint8Array): Promise<boolean> {
  return invoke('write_pty', bytes, { headers: { 'x-session-id': String(tabId) } }).then(
    () => {
      reportedWriteFailures.delete(tabId);
      return true;
    },
    (err) => {
      if (reportedWriteFailures.has(tabId)) return false;
      reportedWriteFailures.add(tabId);
      notifyError('Terminal is not accepting input', err);
      return false;
    },
  );
}

/**
 * Send the same bytes to every tab in `tabIds`.
 *
 * The one fan-out point: `lib/splitPanes.ts::inputTargets` decides the list,
 * this just delivers. Fire-and-forget per tab, like the single-tab write — a
 * dead pane must not swallow the keystroke others are waiting for.
 */
export function writeBytesToTabs(tabIds: readonly number[], bytes: Uint8Array): void {
  for (const tabId of tabIds) writeBytesToPty(tabId, bytes);
}

function writeTextToTabs(tabIds: readonly number[], text: string): void {
  writeBytesToTabs(tabIds, ENCODER.encode(text));
}

/**
 * Type local file paths into a pane. A remote (ssh) session cannot open a path
 * on this machine, so its files are copied there and the remote paths typed.
 */
export async function typePlacedFiles(
  tabId: number,
  paths: readonly string[],
  format: (paths: string[]) => string,
): Promise<void> {
  const host = useDomainStore.getState().sessions.find((s) => s.id === tabId)?.remote_host;
  if (!host) {
    writeTextToPty(tabId, format([...paths]));
    return;
  }
  const progress = useUiStore.getState().pushInAppNotification({
    kind: 'copied',
    persistent: true,
    title: `Copying to ${host}…`,
    body: '',
    session_id: 0,
    pane_id: null,
  });
  try {
    const placed: string[] = [];
    for (const path of paths) {
      placed.push(await invoke<string>('place_session_file', { sessionId: tabId, path }));
    }
    // Closed meanwhile: type nothing.
    if (useDomainStore.getState().activeTabs.includes(tabId)) {
      writeTextToPty(tabId, format(placed));
    }
  } catch (err) {
    notifyError('Could not copy the file to the remote host', err);
  } finally {
    useUiStore.getState().removeInAppNotification(progress);
  }
}

/**
 * Replies xterm.js emits on `onData` that answer the program, not the user.
 *
 * Anchored, each alternative a whole reply (xterm emits one per `onData`
 * call). Excludes a bare `CSI … u` — under the kitty keyboard protocol that
 * IS a keystroke — but keeps the `?`-prefixed query reply, which no key
 * produces. Derived from every `triggerDataEvent` call site in
 * `@xterm/xterm`; asserted against that list in `terminalIo.test.ts`.
 */
const TERMINAL_REPORT =
  /^(?:\x1b\[[?>]?[0-9;]*[cnRt]|\x1b\[\??[0-9;]*\$y|\x1b\[\?[0-9;]*u|\x1b\[[IO]|\x1b\[<[0-9;]*[Mm]|\x1b\[M[\s\S]{3}|\x1bP[01]\$r[\s\S]*\x1b\\|\x1b\][0-9;]*rgb:[0-9a-fA-F/]*(?:\x07|\x1b\\))$/;

/**
 * Is `data` a reply this terminal generated, rather than user input?
 *
 * A reply fires on whichever pane's *output* stream carried the query, which
 * may not be the focused pane — it must never be fanned out or handed to the
 * focused pane. Misdelivered, it is typed into the wrong PTY (e.g. zsh renders
 * `ESC[?1;2c` as literal `1;2c`). A false positive only costs fan-out to
 * sibling panes, so classification is allowed to be conservative.
 */
export function isTerminalReport(data: string): boolean {
  return TERMINAL_REPORT.test(data);
}

export function getClipboardText(terminal: Terminal, normalize: boolean): string {
  return normalize ? normalizeSelection(terminal) : (terminal.getSelection() ?? '');
}

/**
 * Deliver pasted text, wrapped per tab in bracketed-paste markers when that
 * tab's foreground program asked for them.
 *
 * Not optional decoration: without the markers a long paste reaches the
 * program as an indistinguishable run of keystrokes, and a TUI that batches
 * input by arrival timing (Claude Code, Codex) splits it across reads — the
 * newlines in the earlier reads act as Enter and only the text after the last
 * one survives in the prompt. The markers state the paste's extent explicitly,
 * so the size of the text stops mattering.
 *
 * Per tab, not once for the whole fan-out: broadcast can span a shell with the
 * mode off and an AI CLI with it on, and markers sent to the former would show
 * up as literal `[200~`.
 */
function pasteTextToTabs(tabIds: readonly number[], text: string): void {
  for (const tabId of tabIds) writeTextToPty(tabId, wrapBracketedPaste(tabId, text));
}

/**
 * Paste from the native clipboard into the PTY.
 *
 * Uses tauri-plugin-clipboard-manager rather than `navigator.clipboard.read()`,
 * which triggers macOS's system "Paste" popup on 14+. Text first when it
 * spans more than one line or cell, then image (Claude Code's image-paste
 * workflow), then single-line text.
 *
 * The image path writes its temp-file path unbracketed — one short line the
 * CLIs read as a typed attachment path, where a paste preview would hide it.
 *
 * `tabIds` rather than one id so a paste under broadcast reaches every pane;
 * clipboard is read once and the same text delivered to each.
 */
export async function pasteIntoPty(tabIds: readonly number[]): Promise<void> {
  // Office and iWork put both the text and a rendered image flavour on the
  // pasteboard, and the text is what the user meant — pasting the rendered
  // PNG's path instead is never right for a copied cell range or paragraph.
  // A single line is left to the image path below: a Finder file copy's text
  // is the filename and Safari's Copy Image puts the URL there, and both
  // should still paste the image Claude Code's attachment flow expects.
  let text = '';
  try {
    text = (await readText()) ?? '';
  } catch {
    // No text flavour — the screenshot case.
  }
  if (text.includes('\n') || text.includes('\t')) {
    const pasted = await resolveMultilinePaste(tabIds, normalizePaste(text));
    if (pasted !== null) pasteTextToTabs(tabIds, pasted);
    return;
  }
  let imageFailed = false;
  try {
    const img = await readImage();
    try {
      const [rgba, size] = await Promise.all([img.rgba(), img.size()]);
      if (rgba.length > 0 && size.width > 0 && size.height > 0) {
        // Raw IPC body, same reason as writeBytesToPty — ~4x smaller on the wire.
        // Compressed when we can: a screenshot's RGBA is over the host's body cap.
        const { encoded } = img as { encoded?: () => Promise<Uint8Array> };
        let path = '';
        try {
          path = await invoke<string>('save_clipboard_image', encoded ? await encoded() : rgba, {
            headers: encoded
              ? { 'x-image-format': 'encoded' }
              : {
                  'x-image-width': String(size.width),
                  'x-image-height': String(size.height),
                },
          });
        } catch (err) {
          imageFailed = true;
          notifyError('Could not paste the image', err);
        }
        if (path) {
          for (const tabId of tabIds) {
            void typePlacedFiles(tabId, [path], (p) => quoteDroppedPath(p[0]));
          }
          return;
        }
      }
    } finally {
      await img.close().catch(() => {});
    }
  } catch {
    // No image on clipboard — the common case. Fall through to text.
  }
  if (text) {
    pasteTextToTabs(tabIds, normalizePaste(text));
    return;
  }
  if (!imageFailed) notifyNothingToPaste();
}

/**
 * Say that a paste found nothing to paste.
 *
 * Cmd+V producing no bytes looks like a dropped keystroke; this is the only
 * place that knows both clipboard reads came back empty. Uses the transient
 * `copied` kind — an empty clipboard is routine, not an error.
 */
function notifyNothingToPaste(): void {
  useUiStore.getState().pushInAppNotification({
    kind: 'copied',
    title: 'Nothing to paste',
    body: '',
    session_id: 0,
    pane_id: null,
  });
}

interface KeyHandlerOptions {
  /** Read at keystroke time so a settings toggle takes effect without remount. */
  normalizeOnCopy: () => boolean;
  shiftEnterNewline: () => boolean;
  /**
   * Tabs this pane's input should reach, resolved at keystroke time — same
   * reason as the flags above: broadcast/split/close must take effect on the
   * next keystroke, and the handler is installed once per terminal lifetime.
   */
  inputTargets: () => readonly number[];
  /**
   * True when this keydown is an app shortcut the window listener must see —
   * e.g. Ctrl+K on Linux, which xterm would otherwise consume as a control
   * sequence. Returning `false` from `attachCustomKeyEventHandler` lets the
   * event reach the window without xterm's `preventDefault`.
   */
  isAppShortcut: (event: KeyboardEvent) => boolean;
}

/**
 * Newline shortcut for AI CLIs: `Shift+Enter` or `Ctrl+J`.
 *
 * xterm's defaults (CR for Shift+Enter, LF for Ctrl+J) are both "submit" to
 * Claude Code / Codex. The caller sends ESC+CR instead, which those tools
 * read as a literal newline within the prompt.
 *
 * Exported so `lib/shortcutReference.ts` lists the chord it actually
 * matches, rather than a second hand-written copy.
 */
export function isLiteralNewlineChord(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>,
): boolean {
  const noOtherMods = !event.altKey && !event.metaKey;
  const isShiftEnter = event.key === 'Enter' && event.shiftKey && !event.ctrlKey && noOtherMods;
  const isCtrlJ =
    (event.key === 'j' || event.key === 'J') && event.ctrlKey && !event.shiftKey && noOtherMods;
  return isShiftEnter || isCtrlJ;
}

/**
 * Install the Cmd+C / Cmd+V / newline-shortcut handling.
 *
 * Returns nothing: xterm holds the handler for the terminal's lifetime and
 * drops it on `terminal.dispose()`.
 */
export function installKeyHandlers(
  terminal: Terminal,
  { normalizeOnCopy, shiftEnterNewline, inputTargets, isAppShortcut }: KeyHandlerOptions,
): void {
  terminal.attachCustomKeyEventHandler((event) => {
    // App shortcuts first: without this, xterm's keydown processing consumes
    // Ctrl+K/W/F/… on Linux/Windows as control sequences, and the window
    // listener in `useGlobalShortcuts` never sees them. Returning false skips
    // xterm's own preventDefault, so the event bubbles to window unchanged.
    if (event.type === 'keydown' && isAppShortcut(event)) return false;
    if (event.type === 'keydown' && event.metaKey && event.key === 'v') {
      // preventDefault stops xterm's own 'paste' DOM listener from also
      // firing and double-writing (Edit > Paste also wires Cmd+V).
      event.preventDefault();
      pasteIntoPty(inputTargets()).catch(logRejection('paste_into_pty'));
      return false;
    }
    if (event.type === 'keydown' && event.metaKey && event.key === 'c') {
      const selection = getClipboardText(terminal, normalizeOnCopy());
      if (selection) {
        event.preventDefault();
        copyToClipboard(selection);
        return false;
      }
      // No selection → let Cmd+C pass through as SIGINT.
    }
    if (event.type === 'keydown' && shiftEnterNewline() && isLiteralNewlineChord(event)) {
      writeTextToTabs(inputTargets(), '\x1b\r');
      return false;
    }
    return true;
  });
}

/**
 * Debounce collapsing xterm's per-cell onSelectionChange burst into one write.
 * Exported so a test can assert the real number instead of sleeping longer
 * than it — see the copy-on-select suite in `TerminalTab.test.tsx`.
 */
export const COPY_ON_SELECT_DEBOUNCE_MS = 120;

interface CopyOnSelectOptions {
  /** Read at selection time so a settings toggle takes effect without remount. */
  enabled: () => boolean;
  normalizeOnCopy: () => boolean;
  /**
   * True while search is open — match-stepping moves the selection, which
   * would otherwise rewrite the clipboard on every hit.
   */
  searchOpen: () => boolean;
}

/**
 * Install copy-on-select. Returns a disposer that also cancels a pending write.
 *
 * xterm fires `onSelectionChange` per changed cell during a drag, plus once
 * more on mouse-up; the trailing debounce collapses that into one write per
 * drag/shift-click/double-click.
 */
export function installCopyOnSelect(
  terminal: Terminal,
  { enabled, normalizeOnCopy, searchOpen }: CopyOnSelectOptions,
): () => void {
  let debounce: number | undefined;
  const disposable = terminal.onSelectionChange(() => {
    if (!enabled() || searchOpen()) return;
    window.clearTimeout(debounce);
    debounce = window.setTimeout(() => {
      const selection = getClipboardText(terminal, normalizeOnCopy());
      if (selection) copyToClipboard(selection);
    }, COPY_ON_SELECT_DEBOUNCE_MS);
  });
  return () => {
    disposable.dispose();
    if (debounce !== undefined) window.clearTimeout(debounce);
  };
}

/** What the user did about a pending "ask" prompt. */
export type Osc52Decision = 'once' | 'session' | 'deny';

/** Above this, a write is dropped unconditionally — see `installOsc52Clipboard`. */
export const OSC52_MAX_PAYLOAD_BYTES = 100 * 1024;

export interface Osc52ClipboardOptions {
  /** Read live — a settings change takes effect on the pane's next write. */
  policy: () => Osc52ClipboardPolicy;
  /** True once this pane's session has approved "remember for this session". */
  sessionAllowed: () => boolean;
  /** Record that approval, so later writes this session skip the prompt. */
  allowForSession: () => void;
  /**
   * Show the in-app confirm for a pending write and resolve once the user
   * decides. NOT `window.confirm` — there is no native dialog under
   * WKWebView, and blocking the one JS thread a PTY write handler runs on
   * would freeze the pane.
   */
  confirm: (paneLabel: string, preview: string) => Promise<Osc52Decision>;
  /** Named in the toast and the confirm prompt. */
  paneLabel: string;
  /**
   * Called with the payload of a write that reached the clipboard, for the
   * per-pane audit log. The callee must reduce it to a summary — the payload
   * itself must not be stored.
   */
  onWrite?: (text: string) => void;
}

/**
 * Serve OSC 52 clipboard writes from programs running in the PTY.
 *
 * xterm.js ships no handler for OSC 52, so a CLI that copies this way (Claude
 * Code's copy chord, tmux, vim's `+ register over ssh) writes into a void and
 * reports only that it emitted the sequence. Reads (`?`) are refused: they
 * would let anything in the PTY exfiltrate the system clipboard.
 *
 * Terminal output is attacker-influenced, and this is a clipboard write with
 * no OS-level prompt of its own, so `policy` gates it: `off` drops every
 * write, `ask` requires an in-app confirm (once per pane per session, unless
 * the user declines each time), `allow` writes straight through.
 *
 * Returns nothing: xterm holds the handler for the terminal's lifetime and
 * drops it on `terminal.dispose()`.
 */
export function installOsc52Clipboard(terminal: Terminal, options: Osc52ClipboardOptions): void {
  const write = (text: string): void => {
    writeText(text)
      .then(() => {
        // Persisted alongside the toast: a session-allowed write is otherwise
        // only noticeable at the moment it happens.
        options.onWrite?.(text);
        notifyInfo('Clipboard updated', `${options.paneLabel} copied text via OSC 52.`);
      })
      .catch(logRejection('clipboard_write'));
  };

  terminal.parser.registerOscHandler(52, (data) => {
    const policy = options.policy();
    if (policy === 'off') return true;
    const sep = data.indexOf(';');
    if (sep === -1) return true;
    const selection = data.slice(0, sep);
    const payload = data.slice(sep + 1);
    if (payload === '?') return true;
    // Only the clipboard selection ('c', or the empty default) maps to the
    // system clipboard; X11 primary/secondary/cut buffers have no macOS
    // equivalent, so they are swallowed rather than misfiled.
    if (selection !== '' && !selection.includes('c')) return true;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(payload);
    } catch {
      return true;
    }
    // A CLI with a bug (or an attacker) can emit an arbitrarily large payload;
    // nothing about OSC 52 bounds it, so this does.
    if (bytes.byteLength > OSC52_MAX_PAYLOAD_BYTES) return true;
    let text: string;
    try {
      text = new TextDecoder().decode(bytes);
    } catch {
      return true;
    }
    if (policy === 'allow' || options.sessionAllowed()) {
      write(text);
      return true;
    }
    // 'ask': resolves later, off the OSC-handler call stack — the handler
    // itself must return synchronously either way ("handled", not "approved").
    void options.confirm(options.paneLabel, text).then((decision) => {
      if (decision === 'deny') return;
      if (decision === 'session') options.allowForSession();
      write(text);
    });
    return true;
  });
}
