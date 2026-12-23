import type { ReactNode } from 'react';
import styles from '../SettingsPanel.module.css';

/**
 * The primitives every settings section is built from. Kept in one file
 * because they are meaningless apart — each is a few lines of markup whose
 * only job is to stop the sections from re-deriving the same layout.
 */

export function SectionHeader({ title, first = false }: { title: string; first?: boolean }) {
  return <div className={first ? styles.sectionHeaderFirst : styles.sectionHeader}>{title}</div>;
}

export function Helper({ children, tight = false }: { children: ReactNode; tight?: boolean }) {
  return <div className={tight ? styles.helperTight : styles.helper}>{children}</div>;
}

export function RowLabel({ children }: { children: ReactNode }) {
  return <div className={styles.rowLabel}>{children}</div>;
}

/** Label on the left, control on the right. */
export function SettingRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.settingRow}>
      <span className={styles.rowLabel}>{label}</span>
      {children}
    </div>
  );
}

interface ToggleProps {
  on: boolean;
  onToggle: () => void;
  disabled?: boolean;
  label: string;
}

/**
 * A switch. `aria-checked` is what the stylesheet reads to draw the on state,
 * so the accessible state is the visible state by construction.
 */
export function Toggle({ on, onToggle, disabled = false, label }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={styles.toggle}
    >
      <span className={styles.toggleKnob} />
    </button>
  );
}

interface SegmentedProps<T extends string | number> {
  options: { label: string; value: T }[];
  value: T;
  onChange: (value: T) => void;
  groupLabel: string;
}

/** A row of mutually exclusive buttons, e.g. cursor style or scrollback size. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  groupLabel,
}: SegmentedProps<T>) {
  return (
    <div className={styles.buttonRowTight} role="group" aria-label={groupLabel}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          className={styles.segButton}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

interface StepperProps {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  label: string;
  /** Style applied to the "Aa" preview so it renders at the size being chosen. */
  previewStyle: React.CSSProperties;
  tight?: boolean;
}

/** −/+ pair with a live "Aa" preview at the chosen size. */
export function Stepper({
  value,
  min,
  max,
  onChange,
  label,
  previewStyle,
  tight = false,
}: StepperProps) {
  return (
    <div className={tight ? styles.stepperTight : styles.stepper}>
      <button
        type="button"
        className={styles.segButton}
        onClick={() => onChange(Math.max(min, value - 1))}
        aria-label={`Decrease ${label}`}
      >
        −
      </button>
      <span className={styles.stepperValue}>{value} px</span>
      <button
        type="button"
        className={styles.segButton}
        onClick={() => onChange(Math.min(max, value + 1))}
        aria-label={`Increase ${label}`}
      >
        +
      </button>
      <div className={styles.stepperPreview} style={previewStyle} aria-hidden="true">
        Aa
      </div>
    </div>
  );
}
