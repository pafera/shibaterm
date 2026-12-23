import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Terminal } from '@xterm/xterm';
import type { SearchAddon } from '@xterm/addon-search';
import { useUiStore } from '../stores/ui';
import { isImeComposing } from '../lib/imeSubmit';
import { searchDecorations } from '../lib/terminalSearch';
import type { ITheme } from '@xterm/xterm';

// Trailing debounce before a type-ahead search runs. Each run walks the whole
// scrollback and repaints a decoration per match, which is more than a
// keystroke should cost.
const SEARCH_DEBOUNCE_MS = 120;

export interface SearchResults {
  /** 0-based position of the active match, or -1 past the addon's highlight limit. */
  index: number;
  count: number;
}

export const NO_MATCHES: SearchResults = { index: -1, count: 0 };

/**
 * The in-pane scrollback search: query state, debounced type-ahead, stepping,
 * and focus handling.
 *
 * The open/closed flag lives in the UI store because Cmd+F is a window-level
 * chord (see `useGlobalShortcuts`); the query and match counts are per-pane and
 * stay here, so switching tabs and back returns the user to the search they
 * left.
 */
export function useTerminalSearch(
  tabId: number,
  terminalRef: React.RefObject<Terminal | null>,
  loadSearchAddonRef: React.RefObject<(() => Promise<SearchAddon | null>) | null>,
  theme: ITheme,
) {
  const isOpen = useUiStore((s) => s.terminalSearchTabId === tabId);
  // Read the chord counter only while this pane owns the search, else every
  // Cmd+F re-renders every mounted terminal. The pane that *becomes* owner
  // still sees the bump: `terminalSearchTabId`/`terminalSearchSeq` are set in
  // the same store write.
  const seq = useUiStore((s) => (s.terminalSearchTabId === tabId ? s.terminalSearchSeq : 0));
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults>(NO_MATCHES);
  const inputRef = useRef<HTMLInputElement>(null);

  // Highlight colours track the pane's effective theme — see searchDecorations
  // for why they are mixed rather than fixed.
  const decorations = useMemo(() => searchDecorations(theme), [theme]);

  // Holds the addon once loaded, so `close` can clear decorations without
  // triggering a load just to undo work that never happened.
  const searchAddonRef = useRef<SearchAddon | null>(null);

  const run = useCallback(
    async (term: string, direction: 'next' | 'previous', incremental = false) => {
      // Loaded on first use — see `TerminalInstance.loadSearchAddon`. Awaited
      // even for the empty-term clear below, so a load/Escape race can't
      // leave painted decorations behind.
      const addon = (await loadSearchAddonRef.current?.()) ?? null;
      searchAddonRef.current = addon;
      if (!addon) return;
      if (term === '') {
        addon.clearDecorations();
        setResults(NO_MATCHES);
        return;
      }
      if (direction === 'next') addon.findNext(term, { decorations, incremental });
      else addon.findPrevious(term, { decorations, incremental });
    },
    [decorations, loadSearchAddonRef],
  );

  // Search as the user types.
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setTimeout(() => void run(query, 'next', true), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, query, run]);

  // Take focus on open, and again on every Cmd+F even while already showing.
  // Selecting (not clearing) lets the user re-run with Enter or overtype it.
  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isOpen, seq]);

  // Drop this pane's highlights whenever it stops owning the search — Escape
  // and the close button close it explicitly, but Cmd+F on another tab moves
  // `terminalSearchTabId` away with no call into this hook at all, and the
  // previous owner's decorations would otherwise stay painted forever.
  useEffect(() => {
    if (isOpen) return;
    searchAddonRef.current?.clearDecorations();
    setResults(NO_MATCHES);
  }, [isOpen]);

  const close = useCallback(() => {
    useUiStore.getState().closeTerminalSearch();
    // Hand the keyboard back to the PTY — the user came here from typing.
    terminalRef.current?.focus();
  }, [terminalRef]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      // Stop the bubble: Sidebar and the overlays also listen for Escape.
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault();
      void run(query, event.shiftKey ? 'previous' : 'next');
    }
  };

  return { isOpen, query, setQuery, results, setResults, inputRef, run, close, onKeyDown };
}
