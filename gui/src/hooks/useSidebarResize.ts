import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DEFAULT_SIDEBAR, SidebarConfig } from '../types';
import { logRejection } from '../lib/diagnosticLog';

/** Widest the sidebar may be dragged, in px. */
export const MAX_SIDEBAR_PX = 400;
/** How far one arrow-key press moves the handle. */
export const SIDEBAR_KEY_STEP_PX = 16;
/** Dragging narrower than this collapses the sidebar to zero (auto-hide). */
const COLLAPSE_THRESHOLD_PX = 40;
/** Trailing debounce before a drag writes `width_percent` to config.toml. */
const PERSIST_DEBOUNCE_MS = 300;
/** Grace period before a mouse-out actually retracts the peek overlay. */
const PEEK_END_DELAY_MS = 300;

export interface SidebarResize {
  /** Width to render the sidebar at, accounting for an active peek. */
  width: number;
  /** True while the user is dragging the handle — App suppresses text selection. */
  isDragging: boolean;
  /** True when the sidebar is collapsed and currently revealed as an overlay. */
  peeking: boolean;
  startPeek: () => void;
  schedulePeekEnd: () => void;
  /** Handler for the drag handle's mousedown. */
  beginDrag: () => void;
  /** Move the handle by `deltaPx` — the keyboard equivalent of one drag step. */
  nudgeWidth: (deltaPx: number) => void;
  /**
   * Collapse to zero, or restore the last open width — the only way out of a
   * collapsed sidebar that doesn't require finding a 4px hover target.
   */
  toggleCollapsed: () => void;
  /** Adopt the persisted `[sidebar]` config once startup restore has read it. */
  applyPersistedConfig: (config: SidebarConfig) => void;
}

/**
 * Owns everything about the sidebar's width: drag-to-resize, the debounced
 * write-back to `config.toml`, and the auto-hide "peek" overlay.
 *
 * Two load-bearing properties:
 * - **Live width is unthrottled; only persistence is debounced** — tracking
 *   the cursor needs every mousemove, but a write per pixel would hammer
 *   the config file.
 * - **The debounce reads config through a ref, not a closure** — the
 *   trailing callback fires up to `PERSIST_DEBOUNCE_MS` late, so a captured
 *   copy would persist a stale `SidebarConfig` once `[sidebar]` holds more
 *   than its one current field.
 */
export function useSidebarResize(): SidebarResize {
  const [sidebarWidth, setSidebarWidth] = useState(220);
  const [lastOpenWidth, setLastOpenWidth] = useState(220);
  const [isDragging, setIsDragging] = useState(false);
  const [isPeeking, setIsPeeking] = useState(false);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);

  const peekTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Mirror of the loaded SidebarConfig so persisting `width_percent` doesn't
  // drop the other [sidebar] fields.
  const sidebarConfigRef = useRef<SidebarConfig>(DEFAULT_SIDEBAR);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const onResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Shared by pointer drag and keyboard nudge so the two can't drift on the
  // clamp range or the collapse threshold.
  const applyWidth = useCallback((rawPx: number) => {
    const clamped = Math.max(0, Math.min(MAX_SIDEBAR_PX, rawPx));
    const newWidth = clamped < COLLAPSE_THRESHOLD_PX ? 0 : clamped;
    setSidebarWidth(newWidth);
    if (newWidth > 0) setLastOpenWidth(newWidth);

    if (persistTimerRef.current !== null) clearTimeout(persistTimerRef.current);
    persistTimerRef.current = window.setTimeout(() => {
      persistTimerRef.current = null;
      const winW = window.innerWidth || 1;
      const widthPercent = Math.max(0, Math.min(100, Math.round((newWidth / winW) * 100)));
      const next: SidebarConfig = { ...sidebarConfigRef.current, width_percent: widthPercent };
      sidebarConfigRef.current = next;
      invoke('save_sidebar', { sidebar: next }).catch(logRejection('save_sidebar'));
    }, PERSIST_DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: MouseEvent) => applyWidth(e.clientX);
    const onUp = () => setIsDragging(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDragging, applyWidth]);

  // Flush on unmount: preserves a drag-then-quit's width, and stops a
  // scheduled peek retraction firing into a dead component.
  useEffect(
    () => () => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      if (peekTimeoutRef.current !== null) {
        clearTimeout(peekTimeoutRef.current);
        peekTimeoutRef.current = null;
      }
    },
    [],
  );

  const applyPersistedConfig = useCallback((config: SidebarConfig) => {
    sidebarConfigRef.current = config;
    // Same clamp as the drag handler: a width_percent from a wide monitor
    // must not push the sidebar off-screen on a narrower one.
    const px = Math.max(
      0,
      Math.min(MAX_SIDEBAR_PX, Math.round((config.width_percent / 100) * window.innerWidth)),
    );
    setSidebarWidth(px);
    // So the first hover after launch reveals the persisted width, not 220px.
    if (px > 0) setLastOpenWidth(px);
  }, []);

  const peeking = sidebarWidth === 0 && isPeeking;
  const peekWidth = Math.max(lastOpenWidth, Math.floor(windowWidth * 0.2));

  const startPeek = useCallback(() => {
    if (sidebarWidth !== 0) return;
    if (peekTimeoutRef.current !== null) {
      clearTimeout(peekTimeoutRef.current);
      peekTimeoutRef.current = null;
    }
    setIsPeeking(true);
  }, [sidebarWidth]);

  const schedulePeekEnd = useCallback(() => {
    if (peekTimeoutRef.current !== null) return;
    peekTimeoutRef.current = window.setTimeout(() => {
      setIsPeeking(false);
      peekTimeoutRef.current = null;
    }, PEEK_END_DELAY_MS);
  }, []);

  const beginDrag = useCallback(() => {
    // Pins the overlay's width as real width, so it doesn't snap back
    // collapsed the moment the drag starts.
    if (peeking) {
      setSidebarWidth(peekWidth);
      setIsPeeking(false);
    }
    setIsDragging(true);
  }, [peeking, peekWidth]);

  // Measured from the *peeked* width when collapsed, so the first press out
  // of collapsed opens to something visible instead of `0 + step`.
  const nudgeWidth = useCallback(
    (deltaPx: number) => {
      const base = peeking ? peekWidth : sidebarWidth;
      if (peeking) setIsPeeking(false);
      applyWidth(base + deltaPx);
    },
    [applyWidth, peeking, peekWidth, sidebarWidth],
  );

  const toggleCollapsed = useCallback(() => {
    setIsPeeking(false);
    // `lastOpenWidth`, not the default — restoring to 220 would discard a
    // width the user dragged to.
    applyWidth(sidebarWidth === 0 ? lastOpenWidth : 0);
  }, [applyWidth, sidebarWidth, lastOpenWidth]);

  return {
    width: peeking ? peekWidth : sidebarWidth,
    isDragging,
    peeking,
    startPeek,
    schedulePeekEnd,
    beginDrag,
    nudgeWidth,
    toggleCollapsed,
    applyPersistedConfig,
  };
}
