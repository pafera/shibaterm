import { useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { logRejection } from '../lib/diagnosticLog';
import { DEFAULT_APPEARANCE } from '../types';
import { useUiStore } from '../stores/ui';
import { useDomainStore } from '../stores/domain';
import {
  SHORTCUT_ACTIONS,
  chordMatches,
  effectiveChord,
  tabIndexFromEvent,
} from '../lib/keybindings';
import type { ShortcutActionId } from '../lib/keybindings';
import type { SplitDirection } from '../lib/splitPanes';
import { useCloseTab } from './useCloseTab';
import { useReopenClosedTab } from './useReopenClosedTab';
import { useLatestRef } from './useLatestRef';
import { sortWaitingOldestFirst } from '../lib/attentionInbox';
import { resumeSessionAndSelect } from '../lib/sessions';

/** Dispatch a rebindable action as though its chord had been pressed. */
export type ShortcutRunner = (id: ShortcutActionId) => void;

/** Oldest waiting session, or the one after the session on screen. */
function openNextWaiting(): void {
  const domain = useDomainStore.getState();
  const ui = useUiStore.getState();
  const waiting = sortWaitingOldestFirst(domain.sessions, domain.stateEnteredAt);
  const next =
    waiting[(waiting.findIndex((s) => s.id === ui.activeTabId) + 1) % (waiting.length || 1)];
  if (!next) return;
  // Both views cover the tab strip, so the jump would happen behind them.
  ui.setAttentionInboxActive(false);
  ui.setMissionControlActive(false);
  void resumeSessionAndSelect(next, {
    openTab: domain.openTab,
    setSelection: ui.setSelection,
    upsertSession: domain.upsertSession,
    setSupportingTerminals: domain.setSupportingTerminals,
  }).then(() => useUiStore.getState().setActiveTab(next.id));
}

/**
 * Actions that must stay live while a modal is open: each one closes the
 * overlay it opens, so blocking them would leave a modal the keyboard cannot
 * dismiss.
 */
const MODAL_SAFE: ReadonlySet<ShortcutActionId> = new Set([
  'toggle_overview',
  'toggle_mission_control',
  'toggle_digest',
  'toggle_trends',
]);

let fontSave: ReturnType<typeof setTimeout> | undefined;

/** `step` 0 resets. Saved once the presses stop: concurrent config saves race. */
function zoomTerminalFont(step: number): void {
  const { appearance, setAppearance } = useDomainStore.getState();
  const size = step === 0 ? DEFAULT_APPEARANCE.font_size : appearance.font_size + step;
  setAppearance({ ...appearance, font_size: Math.min(32, Math.max(8, size)) });
  clearTimeout(fontSave);
  fontSave = setTimeout(() => {
    const latest = useDomainStore.getState().appearance;
    invoke('save_appearance', { appearance: latest }).catch(logRejection('save_appearance'));
  }, 300);
}

export interface GlobalShortcutHandlers {
  /** Command palette — `open_palette`. */
  onOpenPalette: () => void;
  /** New Session picker — `new_session`. */
  onNewSession: () => void;
  /** New shell tab — `new_shell_tab`. Skips the New Session picker. */
  onNewShellTab: () => void;
  /** Split the terminal area — `split_pane_right` / `split_pane_down`. */
  onSplitPane: (direction: SplitDirection) => void;
  /** Collapse the sidebar to zero width or restore it — `toggle_sidebar`. */
  onToggleSidebar: () => void;
  /** The cross-session history search — `search_history`. */
  onSearchHistory: () => void;
}

/**
 * Window-level keyboard chords that must work regardless of what has focus.
 *
 * Registered once for the component's lifetime: reads callbacks through a
 * ref and focused-tab/chord-overrides through `getState()`, so it never
 * needs to re-bind (re-binding a window listener per render double-handles
 * keystrokes). The returned dispatcher is memoised on those same refs, which
 * is what keeps the effect's one dependency stable.
 *
 * ONE listener, not two: every binding is a canonical chord string compared
 * with `chordMatches` (exact on every modifier), so two actions collide only
 * if literally equal — which the settings editor refuses to save.
 *
 * No typing-target guard, unlike Sidebar's single-key shortcuts: the palette
 * must open even while Sidebar's `/` filter has focus, which is also why
 * `lib/keybindings.ts` requires Cmd/Ctrl in every chord (a bare key here
 * would fire mid-word). The palette stops propagation on its own Escape.
 *
 * Find-in-terminal lives here, not TerminalTab, because the terminal isn't
 * necessarily focused when pressed; the store action resolves it against
 * `activeTabId`. On macOS xterm ignores Cmd chords, so this listener sees
 * them unassisted; on Linux/Windows Ctrl chords like Ctrl+K/F/W are xterm
 * control sequences by default, so `TerminalTab` installs a passthrough
 * against `matchesAnyShortcut` that returns `false` from
 * `attachCustomKeyEventHandler` and lets this listener see them too.
 *
 * The settings editor swallows keydown in the capture phase while recording
 * a chord, so this bubble-phase listener never runs then — see
 * `KeybindingsSettings`.
 */
export function useGlobalShortcuts(handlers: GlobalShortcutHandlers): ShortcutRunner {
  const handlersRef = useLatestRef(handlers);

  // Owns the real teardown invariants (last tab ends the session, a terminal
  // tab kills its PTY), so this routes through it, not the raw store action.
  const closeTab = useCloseTab();
  const closeTabRef = useLatestRef(closeTab);
  const reopenClosedTab = useReopenClosedTab();
  const reopenClosedTabRef = useLatestRef(reopenClosedTab);

  // Outside the effect so the Actions menu can dispatch the same way a chord
  // does — one definition, so a row there can never drift from its keystroke.
  const run = useCallback<ShortcutRunner>(
    (id) => {
      const ui = useUiStore.getState();
      ui.noteActionUsed(id);
      switch (id) {
        case 'open_palette':
          handlersRef.current.onOpenPalette();
          return;
        case 'new_session':
          handlersRef.current.onNewSession();
          return;
        case 'new_shell_tab':
          handlersRef.current.onNewShellTab();
          return;
        case 'next_tab':
          ui.stepTab(1);
          return;
        case 'prev_tab':
          ui.stepTab(-1);
          return;
        case 'toggle_sidebar':
          handlersRef.current.onToggleSidebar();
          return;
        case 'close_tab': {
          const tabId = ui.activeTabId;
          if (tabId != null) void closeTabRef.current(tabId);
          return;
        }
        case 'reopen_closed_tab':
          void reopenClosedTabRef.current();
          return;
        case 'find_in_terminal':
          ui.openTerminalSearch();
          return;
        case 'search_history':
          handlersRef.current.onSearchHistory();
          return;
        case 'split_pane_right':
          handlersRef.current.onSplitPane('row');
          return;
        case 'split_pane_down':
          handlersRef.current.onSplitPane('column');
          return;
        case 'focus_next_pane':
          ui.focusAdjacentPane(1);
          return;
        case 'focus_prev_pane':
          ui.focusAdjacentPane(-1);
          return;
        case 'unsplit_panes':
          ui.unsplitPanes();
          return;
        case 'zoom_pane':
          ui.toggleZoomPane();
          return;
        case 'toggle_broadcast_input':
          ui.toggleBroadcastInput();
          return;
        case 'toggle_overview':
          ui.toggleOverview(); // Overview owns Escape-to-close; this toggles it
          return;
        case 'next_waiting':
          openNextWaiting();
          return;
        case 'toggle_mission_control':
          ui.toggleMissionControl();
          return;
        case 'toggle_digest':
          ui.toggleDigest('summary');
          return;
        case 'toggle_trends':
          ui.toggleDigest('trends'); // opens the digest on the charts tab
          return;
        case 'font_bigger':
          zoomTerminalFont(1);
          return;
        case 'font_smaller':
          zoomTerminalFont(-1);
          return;
        case 'font_reset':
          zoomTerminalFont(0);
          return;
      }
    },
    [handlersRef, closeTabRef, reopenClosedTabRef],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return; // every action here is a one-shot
      // A modal owns the keyboard: a chord must never act on the tabs hidden
      // behind it (Cmd+W inside Settings closed the session underneath).
      const modalOpen = document.querySelector('[aria-modal="true"]') !== null;

      // Before the rebindable table: a user who rebinds onto Cmd+3 means it —
      // digit chords are the fixed default, not the priority. Exact-modifier
      // matching means the two sets only overlap on a deliberate rebind.
      const overrides = useDomainStore.getState().shortcuts;
      const digit = tabIndexFromEvent(e);
      if (
        digit !== null &&
        !modalOpen &&
        !SHORTCUT_ACTIONS.some((a) => chordMatches(e, effectiveChord(a.id, overrides)))
      ) {
        const tabs = useDomainStore.getState().activeTabs;
        if (digit <= tabs.length) {
          e.preventDefault();
          // Same list, same "keep it visible" rule as stepTab: focusTab moves
          // the sidebar's project selection along if the digit lands outside it.
          useUiStore.getState().focusTab(tabs[digit - 1]);
        }
        return;
      }
      for (const action of SHORTCUT_ACTIONS) {
        if (!chordMatches(e, effectiveChord(action.id, overrides))) continue;
        // The toggle chords stay live: each one closes the overlay it opens,
        // so blocking them would leave a modal the keyboard cannot dismiss.
        if (modalOpen && !MODAL_SAFE.has(action.id)) return;
        e.preventDefault();
        run(action.id);
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [run]);

  return run;
}
