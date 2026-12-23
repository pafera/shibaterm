import { useEffect } from 'react';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import { notifyError } from '../lib/notifications';
import { SIDEBAR_KEYS } from '../lib/shortcutReference';
import type { Session } from '../types';

/** Elements that already own Enter/click; the bare-key handler defers to them. */
const SKIP_TARGETS =
  'button, [role="button"], [role="tab"], [role="option"], select, [role="dialog"], a[href]';

interface SidebarShortcutHandlers {
  onOpenSearch: () => void;
  onOpenColorPicker: (projectId: number) => void;
  onResumeSession: (session: Session) => void;
  onSpawnProjectShell: (projectId: number) => Promise<void>;
  onSpawnSessionShell: (sessionId: number) => Promise<unknown>;
}

/**
 * The sidebar's bare single-key shortcuts: `/` filter, `c` colour, `Enter`
 * resume, `t` new shell.
 *
 * Attached at the document level so they work without the Sidebar being
 * focused (e.g. at startup with no selection).
 */
export function useSidebarShortcuts(handlers: SidebarShortcutHandlers) {
  const selection = useUiStore((s) => s.selection);
  const {
    onOpenSearch,
    onOpenColorPicker,
    onResumeSession,
    onSpawnProjectShell,
    onSpawnSessionShell,
  } = handlers;

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // Skip while typing. INPUT covers the search field, TEXTAREA covers
      // xterm.js's hidden helper textarea and any modal <textarea>, and
      // isContentEditable covers rich-text surfaces.
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          // These document-level bare keys must not fire as a *side effect*
          // of activating something else — a tab-strip tab, a banner, a
          // dialog's own button — which is what every match below already
          // owns Enter/click for.
          target.closest(SKIP_TARGETS))
      ) {
        return;
      }
      // Ignore modified chords: `useGlobalShortcuts` separately binds Cmd+T,
      // and the OS owns Cmd+C. Without this, Cmd+T spawned two shells, Cmd+C
      // opened the color picker instead of copying, Cmd+Enter double-resumed.
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === SIDEBAR_KEYS.filter) {
        e.preventDefault();
        onOpenSearch();
        return;
      }
      if (e.key === SIDEBAR_KEYS.color && selection.kind === 'project') {
        onOpenColorPicker(selection.id);
        return;
      }
      if (e.key === SIDEBAR_KEYS.resume && selection.kind === 'session') {
        const session = indexById(useDomainStore.getState().sessions).get(selection.id);
        if (session) onResumeSession(session);
        return;
      }
      if (e.key === SIDEBAR_KEYS.shell && selection.kind === 'project') {
        onSpawnProjectShell(selection.id).catch((err) => notifyError('Failed to open shell', err));
        return;
      }
      if (e.key === SIDEBAR_KEYS.shell && selection.kind === 'session') {
        onSpawnSessionShell(selection.id).catch((err) => notifyError('Failed to spawn shell', err));
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [
    selection,
    onOpenSearch,
    onOpenColorPicker,
    onResumeSession,
    onSpawnProjectShell,
    onSpawnSessionShell,
  ]);
}
