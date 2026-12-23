import { useMemo } from 'react';
import {
  AppearanceConfig,
  DEFAULT_UI_COLOR_OVERRIDES,
  UiColorKey,
  UI_COLOR_KEYS,
} from '../../types';
import { UI_COLOR_SECTIONS, resolveUiThemeColors } from '../../uiTheme';
import { contrastWarnings } from '../../lib/contrast';
import { Helper, SectionHeader } from './controls';
import styles from '../SettingsPanel.module.css';

interface UiColorSettingsProps {
  appearance: AppearanceConfig;
  onChange: (patch: Partial<AppearanceConfig>) => void;
}

/** Per-key overrides on top of the selected theme. */
export default function UiColorSettings({ appearance, onChange }: UiColorSettingsProps) {
  const effective = useMemo(() => resolveUiThemeColors(appearance), [appearance]);
  const hasOverrides = useMemo(
    () => UI_COLOR_KEYS.some((key) => appearance.ui_colors[key] !== null),
    [appearance.ui_colors],
  );

  const setColor = (key: UiColorKey, value: string | null) =>
    onChange({ ui_colors: { ...appearance.ui_colors, [key]: value } });

  // Named, not refused: a deliberately low-contrast theme is legitimate taste.
  // Reset control above stays legible either way, since it's what the warning points at.
  const warnings = useMemo(() => contrastWarnings(effective), [effective]);

  return (
    <>
      <SectionHeader title="CUSTOMIZE" />
      <Helper>Override any color from the selected theme. Changes apply immediately.</Helper>
      {warnings.length > 0 && (
        <div className={styles.contrastWarning} role="status">
          <strong>{warnings.length === 1 ? 'One pair is' : `${warnings.length} pairs are`}</strong>{' '}
          below the WCAG AA contrast minimum of 4.5:1.
          <ul className={styles.contrastList}>
            {warnings.map((w) => (
              <li key={w.label} data-severe={w.severe ? 'true' : undefined}>
                {w.label} — {w.ratio.toFixed(1)}:1
                {w.severe ? ' (effectively unreadable)' : ''}
              </li>
            ))}
          </ul>
          Reset all overrides below to get back to the theme.
        </div>
      )}
      <div className={styles.resetAllRow}>
        <span className={styles.rowLabel}>Reset all overrides</span>
        <button
          type="button"
          className={styles.compactButton}
          disabled={!hasOverrides}
          onClick={() => onChange({ ui_colors: { ...DEFAULT_UI_COLOR_OVERRIDES } })}
        >
          Reset all
        </button>
      </div>

      {UI_COLOR_SECTIONS.map((section) => (
        <div key={section.title} className={styles.colorSection}>
          <div className={styles.colorSectionTitle}>{section.title}</div>
          <div className={styles.colorFields}>
            {section.fields.map(({ key, label, description }) => {
              const overridden = appearance.ui_colors[key] !== null;
              return (
                <div key={key} className={styles.colorField}>
                  <div className={styles.colorFieldInner}>
                    <div className={styles.colorFieldText}>
                      <div className={styles.colorFieldLabel}>{label}</div>
                      <div className={styles.colorFieldDescription}>{description}</div>
                      <div className={styles.colorFieldValue} data-overridden={overridden}>
                        {overridden
                          ? `${appearance.ui_colors[key]} · custom`
                          : `${effective[key]} · preset`}
                      </div>
                    </div>
                    <div className={styles.colorFieldControls}>
                      <input
                        type="color"
                        value={effective[key]}
                        onChange={(e) => setColor(key, e.target.value)}
                        title={label}
                        aria-label={`${label} color`}
                        className={styles.colorInput}
                      />
                      <button
                        type="button"
                        className={styles.compactButton}
                        onClick={() => setColor(key, null)}
                        disabled={!overridden}
                        aria-label={`Reset ${label} to preset`}
                      >
                        Reset
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}
