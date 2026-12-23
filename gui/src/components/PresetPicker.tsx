import { useCallback, useEffect, useState } from 'react';
import type { PresetScope, SessionPreset } from '../types';
import { describePreset, forgetPreset, loadPresets } from '../lib/sessionPresets';
import styles from './Modal.module.css';

interface PresetPickerProps {
  scope: PresetScope;
  /** Fill the form from this preset. The modal decides what each field means. */
  onApply: (preset: SessionPreset) => void;
  /** Bumped by the parent after a start, so the list reflects what was just recorded. */
  refreshKey?: number;
}

/**
 * The "start it the way I started it last time" row above a session modal's
 * fields.
 *
 * Rendered as chips rather than a `<select>`: a preset needs a Forget control
 * beside it (a dropdown of stale paths is worse than no dropdown), and a
 * select option cannot carry one. Absent entirely when nothing is remembered
 * — an empty control asking to be understood is worse than a modal that looks
 * the way it always has.
 */
export default function PresetPicker({ scope, onApply, refreshKey = 0 }: PresetPickerProps) {
  const [presets, setPresets] = useState<SessionPreset[]>([]);

  useEffect(() => {
    let cancelled = false;
    void loadPresets(scope).then((list) => {
      if (!cancelled) setPresets(list);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, refreshKey]);

  const forget = useCallback(async (id: number) => {
    // Removed locally first: the row is gone from the backend either way, and
    // re-listing to learn that would blank the strip mid-click.
    setPresets((current) => current.filter((p) => p.id !== id));
    await forgetPreset(id);
  }, []);

  if (presets.length === 0) return null;

  return (
    <div className={styles.fieldWide}>
      <div className={styles.fieldLabelWide}>Recent</div>
      <div className={styles.chips} role="group" aria-label="Recent configurations">
        {presets.map((preset) => {
          const label = describePreset(preset);
          return (
            <span key={preset.id} className={styles.presetChip}>
              <button
                type="button"
                className={styles.presetChipBody}
                onClick={() => onApply(preset)}
                title={label}
                aria-label={`Use configuration: ${label}`}
              >
                {label}
              </button>
              <button
                type="button"
                className={styles.presetChipForget}
                onClick={() => void forget(preset.id)}
                aria-label={`Forget configuration: ${label}`}
              >
                ×
              </button>
            </span>
          );
        })}
      </div>
    </div>
  );
}
