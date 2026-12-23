import { useCallback, useEffect, useState } from 'react';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import {
  SHORTCUT_ACTIONS,
  chordFromEvent,
  effectiveChord,
  findConflict,
  formatChord,
} from '../lib/keybindings';
import type { ShortcutActionId } from '../lib/keybindings';
import { shortcutReference } from '../lib/shortcutReference';
import styles from './KeybindingsSettings.module.css';

/**
 * The SHORTCUTS section of the settings panel: one row per rebindable action,
 * click the chord to record a new one.
 *
 * Recording installs a **capture-phase** `document` listener with
 * `preventDefault` + `stopPropagation`, which reaches every other keyboard
 * consumer at once since they all listen later in the event path (bubble
 * phase, or a deep textarea) — this is why recording `Cmd+W` rebinds it
 * instead of closing the tab, with no "am I recording?" flag needed.
 *
 * Invariant: nothing else may register a keydown listener in the CAPTURE
 * phase on `window` or `document` — such a listener would run before this
 * one and win.
 */
export default function KeybindingsSettings() {
  const { shortcuts, setShortcuts } = useDomainStore(
    useShallow((s) => ({ shortcuts: s.shortcuts, setShortcuts: s.setShortcuts })),
  );
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stopRecording = useCallback(() => {
    setRecording(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!recording) return;

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        stopRecording();
        return;
      }

      // Backspace clears the override, returning to the shipped default —
      // the only way back for someone who's forgotten what it was.
      if (e.code === 'Backspace' || e.code === 'Delete') {
        const next = { ...shortcuts };
        delete next[recording];
        setShortcuts(next);
        stopRecording();
        return;
      }

      const result = chordFromEvent(e);
      // A modifier on its own: the user is still assembling the chord.
      if (result === null) return;
      if ('error' in result) {
        setError(result.error);
        // Stay in recording mode — the user can just press something else.
        return;
      }

      const conflict = findConflict(result.chord, recording, shortcuts);
      if (conflict) {
        setError(`${formatChord(result.chord)} is already used by "${conflict.label}"`);
        return;
      }

      setShortcuts({ ...shortcuts, [recording]: result.chord });
      stopRecording();
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [recording, shortcuts, setShortcuts, stopRecording]);

  const hasOverrides = SHORTCUT_ACTIONS.some((a) => shortcuts[a.id]);
  // Filtered by `actionId`, not group title, so a new group can't be
  // silently left out of either half.
  const fixedGroups = shortcutReference(shortcuts).filter((g) =>
    g.rows.every((r) => r.actionId === undefined),
  );

  return (
    <div>
      {SHORTCUT_ACTIONS.map((action) => {
        const isRecording = recording === action.id;
        const isCustom = Boolean(shortcuts[action.id]);
        const chord = effectiveChord(action.id, shortcuts);
        return (
          <div key={action.id} className={styles.row}>
            <div className={styles.rowText}>
              <div className={styles.label}>
                {action.label}
                {isCustom && <span className={styles.customTag}> · custom</span>}
              </div>
              <div className={styles.description}>{action.description}</div>
            </div>
            <button
              type="button"
              aria-label={`${action.label} shortcut, currently ${formatChord(chord)}`}
              onClick={() =>
                isRecording ? stopRecording() : (setError(null), setRecording(action.id))
              }
              className={styles.chord}
              data-state={isRecording ? 'recording' : isCustom ? 'custom' : 'default'}
            >
              {isRecording ? 'Press…' : formatChord(chord)}
            </button>
          </div>
        );
      })}

      <div className={styles.hint} data-error={error ? 'true' : undefined}>
        {error ??
          (recording
            ? 'Hold Cmd or Ctrl and press a key. Backspace restores the default, Esc cancels.'
            : 'Click a shortcut to change it. Chords must include Cmd or Ctrl.')}
      </div>

      <button
        type="button"
        onClick={() => {
          setShortcuts({});
          stopRecording();
        }}
        disabled={!hasOverrides}
        className={styles.reset}
      >
        Reset all shortcuts
      </button>

      {/* Non-rebindable chords (menu accelerators, digit chords, sidebar's
          bare keys) as read-only rows — each fixed for a reason the group's
          note states. */}
      {fixedGroups.map((group) => (
        <div key={group.title} className={styles.refGroup}>
          <div className={styles.refTitle}>{group.title}</div>
          {group.note && <div className={styles.refNote}>{group.note}</div>}
          {group.rows.map((row) => (
            <div key={row.label} className={styles.row}>
              <div className={styles.rowText}>
                <div className={styles.label}>{row.label}</div>
                <div className={styles.description}>{row.description}</div>
              </div>
              <span className={styles.chordFixed}>{row.chord}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
