import { useCallback, useEffect, useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { SHORTCUT_ACTIONS, effectiveChord, formatChord } from '../lib/keybindings';
import type { ShortcutActionId, ShortcutMeta } from '../lib/keybindings';
import type { ShortcutRunner } from '../hooks/useGlobalShortcuts';
import { logRejection } from '../lib/diagnosticLog';
import type { SettingsSectionId } from '../lib/settingsSections';
import styles from './ActionsMenu.module.css';

interface ActionsMenuProps {
  onClose: () => void;
  onOpenSettings: (section: SettingsSectionId) => void;
  onRunAction: ShortcutRunner;
}

/**
 * Every rebindable action, the chord it currently answers to, and a way to
 * run it. Reads `SHORTCUT_ACTIONS` through `effectiveChord`, so a rebind
 * shows here without a second copy of the table.
 *
 * Three columns, in the order a user reaches for them: Favorites (pinned by
 * hand), Recently used (the last five dispatched, from a chord or from here),
 * then everything, sorted by label. "All" repeats what the first two show
 * rather than subtracting it — a list whose rows move when you use them is a
 * list you cannot learn the shape of.
 *
 * The two short columns render an empty state rather than collapsing: they
 * are beside the long one, so hiding them would resize the other columns
 * under the cursor on the click that pinned a row.
 */
export default function ActionsMenu({ onClose, onOpenSettings, onRunAction }: ActionsMenuProps) {
  const { overrides, favoriteActionIds, toggleFavoriteAction } = useDomainStore(
    useShallow((s) => ({
      overrides: s.shortcuts,
      favoriteActionIds: s.favoriteActionIds,
      toggleFavoriteAction: s.toggleFavoriteAction,
    })),
  );
  const recentActionIds = useUiStore((s) => s.recentActionIds);
  const panelRef = useRef<HTMLDivElement>(null);

  // Same dismissal contract as NotificationCenter: a popover, not a dialog.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onPointerDown = (e: MouseEvent) => {
      if (!panelRef.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    // Capture: a click on the button that opened it must not both close this
    // and re-open it from the button's own handler.
    window.addEventListener('mousedown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown, true);
    };
  }, [onClose]);

  const byId = useMemo(
    () => new Map<ShortcutActionId, ShortcutMeta>(SHORTCUT_ACTIONS.map((a) => [a.id, a])),
    [],
  );

  // `localeCompare`, not `<`: the labels are prose, and a case-sensitive
  // comparison would sort every capitalised label ahead of the rest.
  const sorted = useMemo(
    () => [...SHORTCUT_ACTIONS].sort((a, b) => a.label.localeCompare(b.label)),
    [],
  );

  // Favorites keep insertion order, recents keep use order: both are
  // sequences the user produced, and re-sorting them would discard that.
  const resolve = useCallback(
    (ids: readonly ShortcutActionId[]) =>
      ids.map((id) => byId.get(id)).filter((a): a is ShortcutMeta => a !== undefined),
    [byId],
  );
  const favorites = useMemo(() => resolve(favoriteActionIds), [resolve, favoriteActionIds]);
  const recents = useMemo(() => resolve(recentActionIds), [resolve, recentActionIds]);

  const favoriteSet = useMemo(() => new Set(favoriteActionIds), [favoriteActionIds]);

  const run = (id: ShortcutActionId) => {
    // Closed first: several of these open a modal or a picker, which must
    // not appear behind a popover that is still capturing clicks away.
    onClose();
    onRunAction(id);
  };

  const toggleFavorite = (id: ShortcutActionId) => {
    // Persisting what the store returned, not what a later render observes:
    // saved on the toggle, since this popover has no Done button.
    const next = toggleFavoriteAction(id);
    invoke('save_actions', { actions: { favorites: next } }).catch(logRejection('save_actions'));
  };

  const section = (title: string, actions: ShortcutMeta[], key: string, empty: string) => (
    <section className={styles.section} aria-label={title}>
      <div className={styles.sectionLabel}>{title}</div>
      {actions.length === 0 ? (
        <div className={styles.empty}>{empty}</div>
      ) : (
        <div role="list">
          {actions.map((action) => {
            const pinned = favoriteSet.has(action.id);
            return (
              <div key={`${key}:${action.id}`} role="listitem" className={styles.row}>
                <button
                  type="button"
                  className={styles.rowBody}
                  onClick={() => run(action.id)}
                  title={action.description}
                >
                  <span className={styles.label}>{action.label}</span>
                  <span className={styles.chord}>
                    {formatChord(effectiveChord(action.id, overrides))}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.star}
                  data-pinned={pinned ? 'true' : undefined}
                  onClick={() => toggleFavorite(action.id)}
                  aria-pressed={pinned}
                  aria-label={
                    pinned ? `Remove favorite: ${action.label}` : `Add favorite: ${action.label}`
                  }
                >
                  {pinned ? '★' : '☆'}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );

  return (
    <div ref={panelRef} className={styles.panel} role="region" aria-label="Actions">
      <div className={styles.header}>
        <span className={styles.title}>Actions</span>
        <button
          type="button"
          className={styles.customize}
          onClick={() => {
            onOpenSettings('shortcuts');
            onClose();
          }}
        >
          Customize
        </button>
      </div>
      <div className={styles.body}>
        {section('Favorites', favorites, 'fav', 'Star an action to pin it here.')}
        {section('Recently used', recents, 'recent', 'Nothing used yet.')}
        {section('All actions', sorted, 'all', '')}
      </div>
    </div>
  );
}
