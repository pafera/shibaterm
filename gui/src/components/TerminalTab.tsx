import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/react/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import { formatMatchCount } from '../lib/terminalSearch';
import { captureViewport } from '../lib/terminalViewport';
import {
  installCopyOnSelect,
  installKeyHandlers,
  installOsc52Clipboard,
  isTerminalReport,
  writeBytesToTabs,
  type Osc52Decision,
} from '../lib/terminalIo';
import Osc52ConfirmModal from './Osc52ConfirmModal';
import MultilinePasteConfirmModal from './MultilinePasteConfirmModal';
import { registerMultilinePasteAsk } from '../lib/multilinePaste';
import type { MultilinePasteDecision } from '../lib/multilinePaste';
import { summarizeOsc52Payload, useOsc52Log } from '../lib/osc52Log';
import { formatDateTime } from '../lib/intl';
// Lazy: only mounted when a link's display text lies about its target — rare.
const TerminalLinkConfirmModal = lazy(() => import('./TerminalLinkConfirmModal'));
import type { PaneGeometry, SplitDirection } from '../lib/splitPanes';
import type { Project, Session, SupportingTerminal, TabId } from '../types';
import { createTerminalInstance, scrollbackLines } from '../lib/terminalInstance';
import { createReplayHandoff } from '../lib/replayHandoff';
import { effectiveChord, formatChord, matchesAnyShortcut } from '../lib/keybindings';
import type { ShortcutActionId } from '../lib/keybindings';
import { copyToClipboard } from '../lib/clipboard';
import { getClipboardText, pasteIntoPty } from '../lib/terminalIo';
import { logRejection } from '../lib/diagnosticLog';
import { resumeDormantSession } from '../lib/resumeDormantSession';
import { toolDisplayName } from '../lib/tool';
import { sessionAccessibleName, unresolvedTabAccessibleName } from '../lib/sessionLabel';
import { TERMINAL_THEMES, themeToAnsiOsc } from '../themes';
import { registerTerminal } from '../hooks/useTauriEvents';
import { useSidebarActions } from '../hooks/useSidebarActions';
import { spawnPtyForTab } from '../lib/ptySpawn';
import { useLatestRef } from '../hooks/useLatestRef';
import { useWebglRenderer } from '../hooks/useWebglRenderer';
import { useTerminalSearch } from '../hooks/useTerminalSearch';
import TerminalOverlayPanel from './terminal/TerminalOverlayPanel';
import TerminalSearchBar from './terminal/TerminalSearchBar';
import { tabDomId, tabPanelDomId } from '../lib/aria';
import { effectiveFontFamily } from '../lib/fonts';
import styles from './TerminalTab.module.css';
import '@xterm/xterm/css/xterm.css';

// Trailing debounce before a container resize is pushed to the PTY. Short
// enough to feel live, long enough to collapse a divider drag's per-frame
// storm into one round trip.
const RESIZE_IPC_DEBOUNCE_MS = 60;

const MAX_OSC52_ASKS = 3;

/** Trailing-edge delay before a supporting shell's OSC title reaches SQLite. */
const TITLE_PERSIST_DEBOUNCE_MS = 1000;

// One encoder for the whole module: TextEncoder is stateless, and `onData` runs
// on every keystroke.
const INPUT_ENCODER = new TextEncoder();

/**
 * Tell the backend the grid `fit` last proposed for this pane.
 *
 * `resize_pty` on a session with no PTY yet is recorded as the size the next
 * spawn opens at (falling back to 80x24 if none was ever sent), so this must
 * run even for a pane whose geometry never changes again. Separated from the
 * fit only in the container observer below, which fits every frame but
 * debounces the IPC.
 */
function syncPtySize(fit: FitAddon, tabId: TabId): void {
  const dims = fit.proposeDimensions();
  if (!dims) return;
  invoke('resize_pty', { sessionId: tabId, cols: dims.cols, rows: dims.rows }).catch(() => {});
}

/** Fit the grid to the pane and send the result. See `syncPtySize`. */
function fitAndSyncPtySize(fit: FitAddon, tabId: TabId): void {
  fit.fit();
  syncPtySize(fit, tabId);
}

interface TabSessionInfo {
  projectTerminalTheme: string | null;
  sessionStatus: Session['status'] | null;
  sessionTool: string | null;
  sessionId: number | null;
  /** These three feed the pane's accessible name. See `paneAccessibleName`. */
  projectName: string | null;
  sessionAutoAccept: boolean;
  terminalLabel: string | null;
}

/**
 * The name a screen reader announces for this pane.
 *
 * A supporting terminal announces its own label, not the session's:
 * `resolveTabSession` resolves a child shell up to its owning session for
 * theme/overlays, but that would make it announce identically to the pane it
 * sits beside.
 */
function paneAccessibleName(tabId: TabId, info: TabSessionInfo, dormant: boolean): string {
  if (tabId < 0) return info.terminalLabel ?? unresolvedTabAccessibleName(tabId);
  const { sessionTool, sessionStatus, projectName } = info;
  // Startup, before session/project lists load. Pane is already focusable
  // and needs a name now, not once the store fills in.
  if (sessionTool === null || sessionStatus === null || projectName === null) {
    return unresolvedTabAccessibleName(tabId);
  }
  return sessionAccessibleName(
    { tool: sessionTool, auto_accept: info.sessionAutoAccept, status: sessionStatus },
    projectName,
    { dormant },
  );
}

/**
 * Resolve a tab to the session behind it, and that session to its project:
 *
 *   tabId > 0  → session_id     → session.project_id
 *   tabId < 0  → -terminal_id   → supportingTerminal.session_id → project_id
 *
 * All-null when the mapping isn't loaded yet (app startup); caller then falls
 * back to the global terminal theme and shows no overlay.
 *
 * Pure and takes the lists as arguments (not the store) so it's unit-testable
 * and callable directly from the selector below. Lookups are O(1) via
 * `lib/byId`, cheap enough to run per mounted pane on every monitor tick.
 */
function resolveTabSession(
  tabId: TabId,
  sessions: Session[],
  supportingTerminals: SupportingTerminal[],
  projects: Project[],
): TabSessionInfo {
  const sessionsById = indexById(sessions);
  const term = tabId < 0 ? indexById(supportingTerminals).get(-tabId) : undefined;
  const session = tabId >= 0 ? sessionsById.get(tabId) : term && sessionsById.get(term.session_id);
  if (!session) {
    return {
      projectTerminalTheme: null,
      sessionStatus: null,
      sessionTool: null,
      sessionId: null,
      projectName: null,
      sessionAutoAccept: false,
      // Kept even here: a terminal whose parent session hasn't loaded still
      // has its own label to announce.
      terminalLabel: term?.label ?? null,
    };
  }
  const project = indexById(projects).get(session.project_id);
  return {
    projectTerminalTheme: project?.terminal_theme ?? null,
    sessionStatus: session.status,
    sessionTool: session.tool,
    sessionId: session.id,
    // "Unknown project", not the tool name (matches tab strip): dropping the
    // project would make every Claude Code pane announce identically.
    projectName: project?.name ?? 'Unknown project',
    sessionAutoAccept: session.auto_accept,
    terminalLabel: term?.label ?? null,
  };
}

interface TerminalTabProps {
  tabId: number;
  /**
   * On screen right now — distinct from focused (every split pane is
   * visible, only one has the keyboard). Resource-costing/size-dependent
   * things (WebGL, fit, PTY dims, overlays) key off this; caret and search
   * bar key off focus.
   */
  visible: boolean;
  /** Position within the pane container, along `axis`. Omit to fill it. */
  rect?: PaneGeometry & { axis: SplitDirection };
  /** Mark this pane as the one holding the keyboard. Only set while split. */
  showFocusRing?: boolean;
  /** This pane is filling the terminal area alone while others stay hidden. */
  zoomed?: boolean;
  /**
   * Tabs a keystroke typed into this pane should reach: identical across
   * panes (a layout property, not a tab property), leads with the active
   * tab. Only the focused pane routes through it; an unfocused pane's
   * `onData` only ever replies to its own program. See `usePaneLayout`.
   */
  inputTargets: TabId[];
  /**
   * Dispatch a rebindable action exactly as its chord would.
   *
   * Threaded in rather than reached for: split and zoom live in the
   * `ShortcutRunner` `App` already builds, and going through it is what stops
   * a menu row from drifting away from the keystroke it claims.
   *
   * Optional because a pane can be rendered outside `App`'s tree (tests), and
   * a row that cannot act is left out rather than shown dead — see the menu.
   */
  runShortcut?: (id: ShortcutActionId) => void;
}

/**
 * Bumped once per body execution, keyed by tabId. Read only by the render-cost
 * test — `Profiler.onRender` fires for a `memo`-wrapped child's boundary even
 * when the child itself bails out, so it can't tell a skipped render from a
 * real one; this counter can.
 */
// eslint-disable-next-line react-refresh/only-export-components -- test-only, not a component
export const renderCounts: Record<number, number> = {};

function TerminalTab({
  tabId,
  visible,
  rect,
  showFocusRing,
  zoomed,
  inputTargets,
  runShortcut,
}: TerminalTabProps) {
  renderCounts[tabId] = (renderCounts[tabId] ?? 0) + 1;
  const focused = useUiStore((s) => s.activeTabId === tabId);
  // Rebindable chords, so the pane menu's hints track Settings → Shortcuts
  // rather than restating a default that a rebind would make a lie.
  const shortcuts = useDomainStore((s) => s.shortcuts);
  // A boolean, not the id: every pane would otherwise re-render on each drag
  // move as the target changed under the cursor.
  const isDropTarget = useUiStore((s) => s.dropTargetTabId === tabId);
  const updateTerminalLabel = useDomainStore((s) => s.updateTerminalLabel);
  const appearance = useDomainStore((s) => s.appearance);
  const terminalPermissions = useDomainStore((s) => s.terminalPermissions);

  // Tab → session → project lookup for this pane's theme and dead-session
  // overlay. See `resolveTabSession`. `useShallow` on the four resolved fields
  // means each mounted pane re-renders only when its own session changes, not
  // on every monitor tick across all panes — selecting the raw arrays coupled
  // every pane to every row's identity.
  //
  // sessionStatus/sessionTool drive the overlay (keyed off the session record,
  // not PTY connection state, so it also catches a clean /exit). Until the
  // mapping loads at startup, effectiveTheme falls back to the global theme;
  // an effect below reapplies via OSC once it arrives.
  const tabSession = useDomainStore(
    useShallow((s) => resolveTabSession(tabId, s.sessions, s.supportingTerminals, s.projects)),
  );
  const { projectTerminalTheme, sessionStatus, sessionTool, sessionId, projectName } = tabSession;
  // Named for the OSC 52 confirm/toast — the terminal's own label if it has
  // one (a supporting shell), else the project it belongs to.
  const paneLabel = tabSession.terminalLabel ?? projectName ?? `Pane ${tabId}`;

  // Dormant: tab on screen, no process spawned yet (or last attempt failed).
  // NOT dead — the "session ended" panel would be wrong since focusing the tab
  // is what resumes it. See useLazyRestoreResume.
  const isDormant = useUiStore(
    (s) => sessionId !== null && s.pendingRestoreResume.includes(sessionId),
  );
  const resumeFailure = useUiStore((s) =>
    sessionId === null ? undefined : s.restoreResumeFailures[sessionId],
  );
  // Minutes this session had been idle when the app ended its process, or
  // undefined if it is dormant for the ordinary reason (a restart).
  const reapedAfterMins = useUiStore((s) =>
    sessionId === null ? undefined : s.reapedSessions[sessionId],
  );
  const effectiveThemeName = projectTerminalTheme ?? appearance.terminal_theme;
  const effectiveTheme = TERMINAL_THEMES[effectiveThemeName] ?? TERMINAL_THEMES.Dark;
  const sessionDead = sessionStatus === 'ended' || sessionStatus === 'crashed';
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  // Re-show the overlay if the session dies while this tab isn't focused.
  // Status only flips alive→dead, so resetting on any change is safe.
  useEffect(() => {
    if (!sessionDead) setOverlayDismissed(false);
  }, [sessionDead]);

  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  // The loader, not the addon: the search chunk is fetched on first Cmd+F, so
  // what a pane holds between mount and that press is the ability to get one.
  const loadSearchAddonRef = useRef<(() => Promise<SearchAddon | null>) | null>(null);

  const search = useTerminalSearch(tabId, terminalRef, loadSearchAddonRef, effectiveTheme);

  // Mirrored for the mount effect and ResizeObserver, which outlive any single
  // value here. `searchOpen` is included because stepping through matches
  // moves the terminal selection — without it copy-on-select would rewrite
  // the clipboard on every next/prev.
  const focusedRef = useLatestRef(focused);
  const visibleRef = useLatestRef(visible);
  const copyOnSelectRef = useLatestRef(appearance.copy_on_select);
  const normalizeOnCopyRef = useLatestRef(appearance.normalize_on_copy);
  const shiftEnterNewlineRef = useLatestRef(appearance.shift_enter_newline);
  // Read at keystroke time, not at install time: broadcast toggles and panes
  // open and close while a terminal lives, and the handler is installed once.
  const inputTargetsRef = useLatestRef(inputTargets);
  const searchOpenRef = useLatestRef(search.isOpen);
  const terminalPermissionsRef = useLatestRef(terminalPermissions);
  const paneLabelRef = useLatestRef(paneLabel);
  // In-memory only, per pane: "allow for this session" from the OSC 52 ask
  // prompt. Never persisted — a durable grant belongs in config, this is a
  // one-tab-lifetime shortcut so a chatty tool stops re-prompting.
  const osc52SessionAllowedRef = useRef(false);
  // Pane menu, and the OSC 52 audit-log panel it opens. The log lives in its
  // own store — nothing but this pane's menu reads it.
  const [paneMenuOpen, setPaneMenuOpen] = useState(false);
  const paneMenuRef = useRef<HTMLDivElement>(null);
  const [osc52LogOpen, setOsc52LogOpen] = useState(false);
  const osc52Entries = useOsc52Log((s) => s.byPane[tabId]) ?? [];
  // Pending OSC 52 clipboard confirms, oldest first. A queue, not one slot: a
  // program can emit a second request while the first prompt is still up, and
  // overwriting a single slot would drop the earlier resolver and swap the
  // preview under the button the user is about to press. Each request carries
  // its own resolver, so an answer always applies to the text it was shown with.
  const [osc52Asks, setOsc52Asks] = useState<
    { id: number; paneLabel: string; preview: string; resolve: (decision: Osc52Decision) => void }[]
  >([]);
  // A mismatched OSC 8 link's confirm — the same queue shape as `osc52Asks`.
  const [linkAsks, setLinkAsks] = useState<
    { id: number; displayText: string; uri: string; resolve: (allowed: boolean) => void }[]
  >([]);
  const askIdRef = useRef(0);
  // Read in the unmount cleanup, which outlives any single render's state.
  const osc52AsksRef = useLatestRef(osc52Asks);
  const linkAsksRef = useLatestRef(linkAsks);
  // The pending multi-line paste confirm, if any. One slot, not a queue: the
  // paste path awaits the answer before writing, so a second paste cannot
  // arrive while this one is unresolved.
  const [pasteAsk, setPasteAsk] = useState<{
    id: number;
    text: string;
    resolve: (decision: MultilinePasteDecision) => void;
  } | null>(null);

  // The pane menu is the only route to the OSC 52 audit log, so it needs a
  // keyboard model and a dismissal that isn't a click back inside the pane:
  // focus lands on the item, Escape returns it to the terminal, and a click
  // anywhere else closes it.
  useEffect(() => {
    if (!paneMenuOpen) return;
    paneMenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const onDown = (e: MouseEvent) => {
      if (!paneMenuRef.current?.contains(e.target as Node)) setPaneMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [paneMenuOpen]);

  // `lib/terminalIo` owns the paste path and has no React tree to render a
  // prompt from, so the pane hands it one. Per tab: a split shows several
  // panes and the prompt belongs to the one the paste is going into.
  useEffect(
    () =>
      registerMultilinePasteAsk(
        tabId,
        (text) =>
          new Promise<MultilinePasteDecision>((resolve) => {
            askIdRef.current += 1;
            setPasteAsk({ id: askIdRef.current, text, resolve });
          }),
      ),
    [tabId],
  );

  const webgl = useWebglRenderer(tabId, terminalRef, containerRef, visibleRef);
  const {
    attach: attachWebgl,
    dispose: disposeWebgl,
    disposeAfterGrace: releaseWebglAfterGrace,
  } = webgl;

  const setSearchResults = search.setResults;

  // Mount xterm.js once, never destroy it. Deliberately deps: [tabId] only —
  // appearance/theme seed the initial Terminal here; later changes apply live
  // via the hot-patch and OSC-theme effects below. Including them here would
  // recreate the terminal on every settings change. Hence exhaustive-deps
  // disable.
  useEffect(() => {
    if (!containerRef.current || terminalRef.current) return;

    const instance = createTerminalInstance(containerRef.current, {
      appearance,
      theme: effectiveTheme,
      onSearchResults: setSearchResults,
      linkPermissions: () => ({
        linksEnabled: terminalPermissionsRef.current.osc8_links_enabled,
        allowFileLinks: terminalPermissionsRef.current.allow_file_links,
      }),
      confirmMismatchedLink: (displayText, uri) =>
        new Promise<boolean>((resolve) => {
          setLinkAsks((prev) => [...prev, { id: askIdRef.current++, displayText, uri, resolve }]);
        }),
    });
    const { terminal, fitAddon, loadSearchAddon } = instance;
    // Published before the WebGL attach below, which reads them. The
    // activation layout-effect fires first on mount and finds `terminalRef`
    // null, so a pane mounting already on screen gets wired here instead.
    terminalRef.current = terminal;
    fitAddonRef.current = fitAddon;
    loadSearchAddonRef.current = loadSearchAddon;

    // WebGL attaches lazily to visible panes only (see useWebglRenderer), budgeted against
    // WKWebView's ~16-context ceiling; attaching to every mounted tab is what evicted
    // background tabs into blank DOM-rendered state. Must attach after `terminal.open()`
    // (guaranteed by createTerminalInstance) and BEFORE the fit: `proposeDimensions` divides
    // by the render service's own cell width, so fitting under the outgoing DOM renderer sizes
    // the grid wrong, and nothing re-fits after the swap — the pane stays painted for the
    // wrong grid until the program next writes, which an idle AI CLI may never do.
    if (visibleRef.current) attachWebgl();
    fitAddon.fit();
    // The one resize_pty round trip a mounted pane needs: the hot-patch and
    // OSC-reapply effects below skip their own first run since it duplicates
    // this.
    if (visibleRef.current) fitAndSyncPtySize(fitAddon, tabId);

    // Attach the OSC-title listener BEFORE any data flows into xterm — the
    // registration and theme write below are both "data flowing in". See
    // `installOscTitleSync`.
    const titleSync = installOscTitleSync(terminal, tabId, updateTerminalLabel);

    // Same ordering rule: a program can emit OSC 52 in its first chunk.
    installOsc52Clipboard(terminal, {
      policy: () => terminalPermissionsRef.current.osc52_clipboard,
      sessionAllowed: () => osc52SessionAllowedRef.current,
      allowForSession: () => {
        osc52SessionAllowedRef.current = true;
      },
      confirm: (label, preview) =>
        new Promise<Osc52Decision>((resolve) => {
          setOsc52Asks((prev) => {
            // A looping program must not stack dialogs without bound.
            if (prev.length >= MAX_OSC52_ASKS) {
              resolve('deny');
              return prev;
            }
            return [...prev, { id: askIdRef.current++, paneLabel: label, preview, resolve }];
          });
        }),
      // Persisted for the pane menu: a session-allowed write is otherwise only
      // noticeable at the moment it happens. The summary keeps size and first
      // line only — never the payload.
      onWrite: (text) => useOsc52Log.getState().record(tabId, summarizeOsc52Payload(text)),
      get paneLabel() {
        return paneLabelRef.current;
      },
    });

    // Live bytes route through the handoff, which holds them until the replay
    // settles, so a repaint of an older screen can't land on newer output.
    // Registered here, before the theme write below, so nothing arriving in
    // that window is dropped.
    const handoff = createReplayHandoff(terminal, tabId);
    const unregister = registerTerminal(tabId, {
      write: handoff.accept,
      // Lets the Overview overlay paint a live thumbnail of this tab...
      snapshot: () => captureViewport(terminal),
      // ...and hand focus back when it closes.
      focus: () => terminal.focus(),
      // Read live, not captured: the mode flips whenever a TUI starts or exits
      // inside this pane, and a paste must see the state at paste time.
      bracketedPaste: () => terminal.modes.bracketedPasteMode,
    });

    // Apply the project's theme via ANSI OSC sequences before the first PTY chunk
    // lands, so any colored output the tool produces is already in the chosen
    // palette. xterm.js parses OSC 4/10/11/12 and repaints immediately.
    terminal.write(themeToAnsiOsc(effectiveTheme));

    // Sized to this terminal's grid, which `fit()` has already established
    // above — the replay is absolute-positioned, so it has to be laid out for
    // the grid that will render it.
    handoff.begin();

    installKeyHandlers(terminal, {
      normalizeOnCopy: () => normalizeOnCopyRef.current,
      shiftEnterNewline: () => shiftEnterNewlineRef.current,
      inputTargets: () => inputTargetsRef.current,
      // Read overrides at keystroke time via getState() so a rebound chord
      // takes effect on the next press, no remount.
      isAppShortcut: (event) => matchesAnyShortcut(event, useDomainStore.getState().shortcuts),
    });

    // Send keyboard input to the PTY — or to every visible pane's PTY while
    // broadcast is on.
    //
    // `onData` also carries this xterm's own replies to queries in its output (device
    // attributes, cursor position, focus reports), which must go to this pane's PTY only,
    // never through `inputTargets` — routing a reply there would type it into whichever shell
    // is active, e.g. `1;2c` landing in zsh.
    const ownTarget = [tabId];
    terminal.onData((data) => {
      const isUserInput = focusedRef.current && !isTerminalReport(data);
      writeBytesToTabs(
        isUserInput ? inputTargetsRef.current : ownTarget,
        INPUT_ENCODER.encode(data),
      );
    });

    const uninstallCopyOnSelect = installCopyOnSelect(terminal, {
      enabled: () => copyOnSelectRef.current,
      normalizeOnCopy: () => normalizeOnCopyRef.current,
      searchOpen: () => searchOpenRef.current,
    });

    if (focusedRef.current) terminal.focus();

    return () => {
      // Settle any prompt still on screen: its resolver would otherwise never
      // fire, and the OSC 52 / link write path waits on it for the pane's life.
      // The latest queue is wanted here, not the mount-time one: these refs
      // track state (`useLatestRef`), not a DOM node React may have swapped.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      for (const ask of osc52AsksRef.current) ask.resolve('deny');
      // eslint-disable-next-line react-hooks/exhaustive-deps
      for (const ask of linkAsksRef.current) ask.resolve(false);
      handoff.dispose();
      unregister();
      titleSync.dispose();
      uninstallCopyOnSelect();
      // Decrement the live-context counter before tearing down the terminal so
      // a closed tab doesn't inflate the count we log on the next loss.
      disposeWebgl();
      instance.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      loadSearchAddonRef.current = null;
    };
  }, [tabId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Attach WebGL to every visible tab; release the moment one is hidden —
  // live contexts equal visible panes (≤ MAX_SPLIT_PANES), not open tabs.
  //
  // useLayoutEffect so the renderer attaches before paint, avoiding a flash
  // of the colorless DOM renderer on tab switch. On first mount this runs
  // before the passive mount effect, so terminalRef is null and attach()
  // no-ops; the mount effect handles that case. Every later switch hits a
  // live terminal.
  useLayoutEffect(() => {
    if (!visible) {
      // Released after a grace window, not on sight: re-attaching
      // re-rasterizes the glyph atlas, and switching back to the tab just
      // left is the common case. Budgeted against the WKWebView ceiling
      // inside the hook, so it can't reintroduce the eviction this design
      // fixed.
      releaseWebglAfterGrace();
      return;
    }
    attachWebgl();
    if (fitAddonRef.current) fitAndSyncPtySize(fitAddonRef.current, tabId);
  }, [visible, tabId, attachWebgl, releaseWebglAfterGrace]);

  // Keyboard follows focus, which in a split moves between panes without
  // anything mounting or unmounting.
  useLayoutEffect(() => {
    if (focused) terminalRef.current?.focus();
  }, [focused]);

  // Hot-patch appearance changes on the live terminal
  const resizeSyncedRef = useRef(false);
  useEffect(() => {
    const term = terminalRef.current;
    const fit = fitAddonRef.current;
    if (!term) return;

    term.options.fontFamily = effectiveFontFamily(appearance.font_family);
    term.options.fontSize = appearance.font_size;
    term.options.cursorStyle = appearance.cursor_style;
    term.options.cursorBlink = appearance.cursor_blink;
    term.options.theme = effectiveTheme;
    term.options.scrollback = scrollbackLines(appearance.scrollback_lines);
    // Hot-patched like the rest: a user turning a screen reader on mid-session
    // should not have to reopen every tab to be able to read them.
    term.options.screenReaderMode = appearance.screen_reader_mode;
    // Hot-patched too: flipping it should take effect in the pane the user is
    // looking at, not only in the next one opened.
    term.options.macOptionIsMeta = appearance.option_as_meta;
    // Re-nudges every already-painted cell, so a raised floor fixes dim output
    // in the panes that are open now, not only the next one opened.
    term.options.minimumContrastRatio = appearance.minimum_contrast_ratio;

    // Re-fit since font size changes affect terminal dimensions. Only for a tab
    // on screen: a hidden container measures zero, and fitting against that
    // would resize the PTY to a degenerate grid. Skipped on this effect's own
    // first run: the mount effect already sent one resize_pty for the initial
    // appearance, so this ref keeps that a second redraw doesn't follow it.
    if (fit && visibleRef.current && resizeSyncedRef.current) fitAndSyncPtySize(fit, tabId);
    resizeSyncedRef.current = true;
  }, [appearance, effectiveTheme, tabId, visibleRef]);

  // Re-apply the theme via OSC whenever the effective theme changes: the user
  // picked a new project theme, or the project mapping just loaded after mount.
  // Writing OSC (not just term.options.theme) is the protocol-level mechanism
  // so any program inside the PTY that also parses OSC sees the update too.
  // Skipped on this effect's own first run — the mount effect already wrote
  // the initial theme once.
  const themeAppliedRef = useRef(false);
  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;
    if (themeAppliedRef.current) {
      term.options.theme = effectiveTheme;
      term.write(themeToAnsiOsc(effectiveTheme));
    }
    themeAppliedRef.current = true;
  }, [effectiveTheme]);

  // Follow the container: window resize, or a divider drag reshaping this
  // pane. Stable observer, reads visibility from a ref.
  //
  // Fit is immediate so the grid tracks the pointer; PTY resize is debounced
  // since each resize_pty is an IPC round trip that redraws the program's
  // whole screen, and a drag fires this every frame. Trailing call lands the
  // final size.
  useEffect(() => {
    let pending: number | undefined;
    const observer = new ResizeObserver(() => {
      if (!visibleRef.current || !fitAddonRef.current) return;
      fitAddonRef.current.fit();
      window.clearTimeout(pending);
      pending = window.setTimeout(() => {
        if (fitAddonRef.current) syncPtySize(fitAddonRef.current, tabId);
      }, RESIZE_IPC_DEBOUNCE_MS);
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => {
      observer.disconnect();
      window.clearTimeout(pending);
    };
  }, [tabId, visibleRef]); // stable — only recreate if tabId changes (it won't)

  const { resumeSession } = useSidebarActions();

  /**
   * Restart this pane's process without leaving the tab.
   *
   * The old screen goes first: a dead process's output is not the new one's,
   * and a restart that leaves it looks like a continuation. RIS resets the
   * terminal, then a dim separator says why the screen is empty.
   *
   * A supporting shell restarts through its own command, which reuses the DB
   * row and no-ops when the process is somehow still live; an AI session goes
   * through `resumeSession`, the same spawn-open-focus path the sidebar uses.
   */
  const restart = () => {
    terminalRef.current?.write('\x1bc\x1b[2m— restarted —\x1b[0m\r\n');
    if (tabId < 0) {
      if (sessionId === null) return;
      void spawnPtyForTab(tabId, () =>
        invoke('resume_supporting_terminal', { terminalId: -tabId, sessionId }),
      );
      return;
    }
    const session = useDomainStore.getState().sessions.find((s) => s.id === tabId);
    if (session) void resumeSession(session);
  };

  const retryResume = () => {
    if (sessionId === null) return;
    void resumeDormantSession(sessionId);
  };

  // A dormant tab gets the restore panel, never the dead-session overlay —
  // it's queued to spawn, not finished. Both key off visibility, not focus:
  // in a split, the unfocused pane is exactly the one likeliest to die while
  // you're looking at it.
  const showRestorePanel = isDormant && sessionId !== null && visible;
  const showOverlay = sessionDead && !isDormant && !overlayDismissed && visible;
  const overlayTitle = sessionStatus === 'crashed' ? 'Session crashed' : 'Session ended';
  // The resume hint only fires for AI tools (claude, codex, etc.) — bare-shell
  // sessions have nothing to resume; pointing the user at the sidebar would be
  // misleading.
  const showResumeHint = sessionTool !== null && sessionTool.toLowerCase() !== 'shell';
  const toolLabel = sessionTool ? toolDisplayName(sessionTool) : 'session';

  return (
    <div
      className={`${styles.pane}${showFocusRing ? ` ${styles.paneFocused}` : ''}`}
      // Other half of the tab-strip contract. `aria-labelledby`, not a second
      // `aria-label` — the pane's name is the tab's, and two copies would
      // drift on rename. `display: none` panes reach no reader.
      role="tabpanel"
      id={tabPanelDomId(tabId)}
      aria-labelledby={tabDomId(tabId)}
      // Read by `tabIdAtPoint` to decide which pane a native file drop landed
      // on. A DOM hit-test, not a React ref map: the drop listener is
      // webview-scoped and lives outside the tree.
      data-tab-id={tabId}
      data-drop-target={isDropTarget || undefined}
      // Geometry along the split axis; cross axis always fills. Absolute
      // positioning, not flex children — every TerminalTab is one flat list
      // in App, and a flex container would move it in the tree, remounting
      // it and destroying the xterm instance and its scrollback.
      style={{ ...paneRect(rect), display: visible ? 'block' : 'none' }} // hidden, NOT unmounted
      // Clicking anywhere in a pane moves the keyboard to it. Capture phase so
      // it lands before xterm starts a selection drag, and guarded so the
      // common single-pane click is not a store write per click.
      onMouseDownCapture={() => {
        if (!focused) useUiStore.getState().setActiveTab(tabId);
        setPaneMenuOpen(false);
      }}
      // Right-click is the pane menu: the only per-pane actions (the OSC 52
      // audit log) need a home, and the terminal owns no context menu of its
      // own, so the browser's default is suppressed.
      onContextMenu={(event) => {
        event.preventDefault();
        setPaneMenuOpen(true);
      }}
    >
      {/*
        `role="application"` sits on the xterm host, not the pane wrapper: it
        suppresses browse mode so keystrokes reach the terminal, which would
        be wrong for the search bar and overlay buttons sharing the wrapper —
        they need ordinary widget navigation.

        Names the region; doesn't make output readable — that's xterm's
        `screenReaderMode`, which costs render perf and lives behind a
        setting.
      */}
      <div
        ref={containerRef}
        className={styles.screen}
        role="application"
        aria-label={paneAccessibleName(tabId, tabSession, isDormant)}
        style={{ background: effectiveTheme.background ?? '#020617' }}
      />
      {zoomed && (
        <div className={styles.zoomBadge} aria-hidden="true">
          Zoomed
        </div>
      )}
      {search.isOpen && (
        <TerminalSearchBar
          query={search.query}
          countLabel={formatMatchCount(search.query, search.results.index, search.results.count)}
          inputRef={search.inputRef}
          onQueryChange={search.setQuery}
          onKeyDown={search.onKeyDown}
          onStep={(direction) => search.run(search.query, direction)}
          onClose={search.close}
        />
      )}
      {showRestorePanel &&
        (resumeFailure === undefined ? (
          reapedAfterMins !== undefined ? (
            // Offers the action rather than narrating one: nothing is
            // resuming this tab, since useLazyRestoreResume refuses a reaped
            // session outright — that's what stops the reap from immediately
            // undoing itself.
            <TerminalOverlayPanel title={`Paused after ${reapedAfterMins} min idle`}>
              <div className={styles.overlayBody}>
                The process was ended to free it up. Your conversation is intact.
              </div>
              <button type="button" onClick={retryResume} className={styles.overlayRetry}>
                Resume
              </button>
            </TerminalOverlayPanel>
          ) : (
            <TerminalOverlayPanel title={`Resuming ${toolLabel}…`}>
              <div className={styles.overlayBody}>Starting this session&rsquo;s process.</div>
            </TerminalOverlayPanel>
          )
        ) : (
          <TerminalOverlayPanel title="Couldn't resume" titleColor="var(--ui-status-error)">
            <div className={styles.overlayBody}>{resumeFailure}</div>
            <button type="button" onClick={retryResume} className={styles.overlayRetry}>
              Retry
            </button>
          </TerminalOverlayPanel>
        ))}
      {showOverlay && (
        <TerminalOverlayPanel
          title={overlayTitle}
          titleColor={sessionStatus === 'crashed' ? 'var(--ui-status-error)' : undefined}
          onDismiss={() => setOverlayDismissed(true)}
          dismissLabel="Dismiss session-ended overlay"
        >
          {showResumeHint && <div className={styles.overlayBody}>Click in sidebar to resume.</div>}
          {/* Focused, so the overlay's own Enter restarts: the pane has no
              keyboard of its own once the process is gone. */}
          <button type="button" onClick={restart} className={styles.overlayRetry} autoFocus>
            Restart
          </button>
        </TerminalOverlayPanel>
      )}
      {paneMenuOpen && (
        <div
          ref={paneMenuRef}
          className={styles.paneMenu}
          role="menu"
          aria-label="Pane menu"
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            setPaneMenuOpen(false);
            // Back to where the keystrokes belong: a closed menu must not
            // leave focus on a node that no longer exists.
            terminalRef.current?.focus();
          }}
        >
          {(() => {
            const term = terminalRef.current;
            // Read once, at open: xterm's selection is not React state, so a
            // `disabled` bound to it would never update while the menu is up.
            const hasSelection = term?.hasSelection() ?? false;
            const close = () => {
              setPaneMenuOpen(false);
              // Back to where the keystrokes belong: a closed menu must not
              // leave focus on a node that no longer exists.
              term?.focus();
            };
            const item = (
              label: string,
              action: ShortcutActionId | null,
              run: () => void,
              disabled = false,
            ) => (
              <button
                key={label}
                type="button"
                role="menuitem"
                className={styles.paneMenuItem}
                disabled={disabled}
                // Run first: closing refocuses the terminal, and a copy has to
                // read the selection while it still exists.
                onClick={() => {
                  run();
                  close();
                }}
              >
                {label}
                {action !== null && <kbd> {formatChord(effectiveChord(action, shortcuts))}</kbd>}
              </button>
            );
            return (
              <>
                {item(
                  'Copy',
                  null,
                  () => {
                    const text = term ? getClipboardText(term, true) : '';
                    if (text) copyToClipboard(text);
                  },
                  !hasSelection,
                )}
                {item('Paste', null, () => void pasteIntoPty([tabId]))}
                {/* Rows that need the app-level runner are omitted, not shown
                    dead, when this pane has none. */}
                {runShortcut && (
                  <>
                    {item('Find', 'find_in_terminal', () => runShortcut('find_in_terminal'))}
                    {item('Split right', 'split_pane_right', () => runShortcut('split_pane_right'))}
                    {item('Split down', 'split_pane_down', () => runShortcut('split_pane_down'))}
                    {item('Zoom pane', 'zoom_pane', () => runShortcut('zoom_pane'))}
                    {item('Close pane', 'close_tab', () => runShortcut('close_tab'))}
                  </>
                )}
                {item(`Clipboard writes (${osc52Entries.length})`, null, () =>
                  setOsc52LogOpen(true),
                )}
              </>
            );
          })()}
        </div>
      )}
      {osc52LogOpen && (
        <TerminalOverlayPanel
          title="Clipboard writes (OSC 52)"
          onDismiss={() => setOsc52LogOpen(false)}
          dismissLabel="Close clipboard log"
        >
          {osc52Entries.length === 0 ? (
            <div className={styles.overlayBody}>No clipboard writes recorded for this pane.</div>
          ) : (
            <>
              <ul className={styles.osc52LogList}>
                {osc52Entries.map((entry, i) => (
                  <li key={`${entry.at}-${i}`}>
                    {formatDateTime(new Date(entry.at))} · {entry.bytes} B · {entry.firstLine}
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className={styles.overlayRetry}
                onClick={() => useOsc52Log.getState().clear(tabId)}
              >
                Clear
              </button>
            </>
          )}
        </TerminalOverlayPanel>
      )}
      {pasteAsk !== null && (
        <MultilinePasteConfirmModal
          key={pasteAsk.id}
          text={pasteAsk.text}
          onDecide={(decision) => {
            pasteAsk.resolve(decision);
            setPasteAsk(null);
          }}
        />
      )}
      {osc52Asks.length > 0 &&
        (() => {
          const ask = osc52Asks[0];
          const settle = (decision: Osc52Decision) => {
            ask.resolve(decision);
            setOsc52Asks((prev) => prev.filter((a) => a.id !== ask.id));
          };
          return (
            // Keyed by ask id: each request gets a fresh modal, so "remember"
            // and the initial focus never carry over from the previous payload.
            <Osc52ConfirmModal
              key={ask.id}
              paneLabel={ask.paneLabel}
              preview={ask.preview}
              onDeny={() => settle('deny')}
              onAllow={(rememberForSession) => settle(rememberForSession ? 'session' : 'once')}
            />
          );
        })()}
      {linkAsks.length > 0 &&
        (() => {
          const ask = linkAsks[0];
          const settle = (allowed: boolean) => {
            ask.resolve(allowed);
            setLinkAsks((prev) => prev.filter((a) => a.id !== ask.id));
          };
          return (
            <Suspense fallback={null}>
              <TerminalLinkConfirmModal
                key={ask.id}
                displayText={ask.displayText}
                uri={ask.uri}
                onDeny={() => settle(false)}
                onAllow={() => settle(true)}
              />
            </Suspense>
          );
        })()}
    </div>
  );
}

/**
 * Keep a supporting terminal's label in step with the OSC title its shell emits.
 *
 * Must be installed BEFORE any data flows into xterm: initial PTY output
 * (drained by the replay handoff, or arriving via the registry write
 * callback) can carry the shell's first title sequence, and installing after
 * either would leave xterm's title updated silently while the label stays
 * stuck on the "terminal N" placeholder until the next prompt.
 *
 * No-op for a session tab (`tabId >= 0`): only supporting terminals carry a
 * shell-assigned label.
 */
function installOscTitleSync(
  terminal: Terminal,
  tabId: TabId,
  updateTerminalLabel: (terminalId: number, label: string) => void,
): { dispose: () => void } {
  if (tabId >= 0) return { dispose: () => {} };
  const terminalId = -tabId;
  let last = '';
  let timer: number | undefined;
  const persist = (label: string): void => {
    invoke('set_terminal_label', { terminalId, label }).catch(logRejection('set_terminal_label'));
  };
  const sub = terminal.onTitleChange((title) => {
    // A spinner glyph or a prompt theme re-emits the same title; the store
    // assignment below is already a no-op then, but the IPC and its DB UPDATE
    // are not — an animating title is one write per frame otherwise.
    if (title === last) return;
    last = title;
    // Store the full OSC title; render sites (Sidebar, TabBar) truncate with
    // CSS ellipsis + native `title=` tooltip.
    updateTerminalLabel(terminalId, title);
    // Persist to DB so a later list_supporting_terminals refresh (e.g. on
    // sibling spawn or session resume) doesn't overwrite the in-memory title
    // with the empty string we wrote at insert time. Debounced, and flushed on
    // dispose, so a close or unmount cannot lose the last title.
    window.clearTimeout(timer);
    timer = window.setTimeout(() => persist(last), TITLE_PERSIST_DEBOUNCE_MS);
  });
  return {
    dispose: () => {
      sub.dispose();
      if (timer !== undefined) {
        window.clearTimeout(timer);
        persist(last);
      }
    },
  };
}

/** Pane offset/size along the split axis; the cross axis always fills. */
function paneRect(rect: TerminalTabProps['rect']): React.CSSProperties {
  if (rect === undefined) return { inset: 0 };
  return rect.axis === 'row'
    ? { top: 0, bottom: 0, left: rect.offset, width: rect.size }
    : { left: 0, right: 0, top: rect.offset, height: rect.size };
}

function rectEqual(a: TerminalTabProps['rect'], b: TerminalTabProps['rect']): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.axis === b.axis && a.offset === b.offset && a.size === b.size;
}

function inputTargetsEqual(a: TabId[], b: TabId[]): boolean {
  return a === b || (a.length === b.length && a.every((id, i) => id === b[i]));
}

// App recomputes `rect`/`inputTargets` on every layout pass, including ones
// triggered by an unrelated session's update, so a reference comparison would
// re-render every mounted pane whenever any one session changes. Compare by
// value instead, so a pane only re-renders for its own prop or store change.
function propsEqual(prev: TerminalTabProps, next: TerminalTabProps): boolean {
  return (
    prev.tabId === next.tabId &&
    prev.visible === next.visible &&
    prev.showFocusRing === next.showFocusRing &&
    prev.zoomed === next.zoomed &&
    rectEqual(prev.rect, next.rect) &&
    inputTargetsEqual(prev.inputTargets, next.inputTargets)
  );
}

export default memo(TerminalTab, propsEqual);
