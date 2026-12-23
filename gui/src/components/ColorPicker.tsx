import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useDomainStore } from '../stores/domain';
import { indexById } from '../lib/byId';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import { logRejection } from '../lib/diagnosticLog';
import { formatError } from '../lib/errors';
import ErrorText from './ErrorText';
import styles from './ColorPicker.module.css';

interface ColorPreset {
  name: string;
  hex: string;
}
interface Config {
  colors: { presets: ColorPreset[] };
}

// A copy here would drift. `null` means "not loaded", distinct from an empty list.
interface ColorPickerProps {
  projectId: number;
  onClose: () => void;
}

export default function ColorPicker({ projectId, onClose }: ColorPickerProps) {
  // Subscribe to this project's colour, not the store — an unselected
  // `useDomainStore()` re-renders on every monitor-tick store write.
  const selected = useDomainStore((s) => indexById(s.projects).get(projectId)?.bg_color ?? null);
  const [presets, setPresets] = useState<ColorPreset[] | null>(null);
  const [presetsFailed, setPresetsFailed] = useState(false);
  // A rejected colour write. Its own state, not `presetsFailed`: that flag is
  // only rendered while the presets are still loading, so a save failure after
  // they arrive would say nothing at all.
  const [saveError, setSaveError] = useState<string | null>(null);
  // The custom swatch mid-drag, before it is committed. `null` = untouched.
  const [custom, setCustom] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);

  // Fetch presets once on mount, saying so on failure rather than silently
  // offering a different palette; "Clear color" stays available either way.
  useEffect(() => {
    let cancelled = false;
    invoke<Config>('get_config')
      .then((c) => {
        if (!cancelled) setPresets(c.colors?.presets ?? []);
      })
      .catch((err) => {
        if (cancelled) return;
        logRejection('load_color_presets')(err);
        setPresetsFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useModalDismiss(onClose);

  const apply = (hex: string | null) => {
    setSaveError(null);
    invoke('update_project_color', { projectId, color: hex })
      .then(() => {
        // Read after the await: a project-list refresh that landed during the
        // IPC would be overwritten by a snapshot taken before it.
        const { projects, setProjects } = useDomainStore.getState();
        setProjects(projects.map((p) => (p.id === projectId ? { ...p, bg_color: hex } : p)));
        onClose();
      })
      .catch((err) => {
        // Stays open on failure: closing would show the old colour with no
        // indication the write was rejected.
        logRejection('update_project_color')(err);
        setSaveError(formatError(err));
      });
  };

  return (
    // Click-outside-to-dismiss via `target === currentTarget`.
    // `role="presentation"`: a click-catcher with no semantics; Escape is
    // the keyboard equivalent.
    <div
      className={styles.overlay}
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Project color"
        className={styles.panel}
      >
        <div className={styles.title}>Project Color</div>
        {saveError !== null && (
          <ErrorText className={styles.status}>Couldn&apos;t save color: {saveError}</ErrorText>
        )}
        {presets === null && (
          <div className={styles.status} role={presetsFailed ? 'alert' : undefined}>
            {presetsFailed ? 'Could not load colors' : 'Loading…'}
          </div>
        )}
        <div role="radiogroup" aria-label="Project color">
          {presets?.map((preset, index) => (
            <button
              key={preset.hex}
              type="button"
              role="radio"
              aria-checked={selected === preset.hex}
              // The first preset takes focus so a keyboard user lands inside
              // the dialog rather than behind it.
              autoFocus={index === 0}
              className={styles.option}
              onClick={() => apply(preset.hex)}
            >
              <span className={styles.swatch} style={{ background: preset.hex }} />
              <span className={styles.optionLabel}>{preset.name}</span>
            </button>
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={selected === null}
            autoFocus={presets !== null && presets.length === 0}
            className={styles.clear}
            onClick={() => apply(null)}
          >
            Clear color
          </button>
        </div>

        {/*
          Any colour, not only the five presets — also the failure-path
          escape: when `get_config` rejects, presets never arrive and this
          control needs nothing from the backend.
        */}
        <label className={styles.customRow}>
          <span className={styles.customLabel}>Custom</span>
          <input
            type="color"
            className={styles.customInput}
            // No "unset" for `<input type=color>`; grey when there's no tint.
            value={custom ?? selected ?? '#808080'}
            aria-label="Custom project color"
            // Local state while dragging, committed on blur — the native
            // picker fires `change` on every gradient step.
            onChange={(e) => setCustom(e.target.value)}
            onBlur={() => {
              if (custom !== null && custom !== selected) apply(custom);
            }}
          />
        </label>
      </div>
    </div>
  );
}
