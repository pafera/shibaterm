import { TERMINAL_THEMES } from '../../themes';
import styles from '../DetailPanel.module.css';

interface TerminalThemePickerProps {
  projectId: number;
  /** The project's override, or null when it follows the global theme. */
  selectedTheme: string | null;
  globalTheme: string;
  onSelect: (projectId: number, themeName: string | null) => void;
}

/**
 * Per-project terminal palette, applied via ANSI OSC escape sequences whenever
 * a terminal in this project starts.
 */
export default function TerminalThemePicker({
  projectId,
  selectedTheme,
  globalTheme,
  onSelect,
}: TerminalThemePickerProps) {
  const themeNames = Object.keys(TERMINAL_THEMES);
  const anySelected = themeNames.some((n) => n === selectedTheme);

  return (
    <div className={styles.group} role="group" aria-label="Terminal Theme">
      <div className={styles.groupLabel}>Terminal Theme</div>
      <div className={styles.themeGrid} role="radiogroup" aria-label="Terminal theme">
        {Object.entries(TERMINAL_THEMES).map(([name, theme], idx) => {
          const selected = selectedTheme === name;
          // Roving tabindex: selected swatch is the entry point, else the first (Tab must still reach the group).
          const focusable = selected || (!anySelected && idx === 0);
          return (
            <button
              key={name}
              type="button"
              className={styles.themeSwatch}
              style={{ background: theme.background }}
              onClick={() => onSelect(projectId, name)}
              role="radio"
              tabIndex={focusable ? 0 : -1}
              aria-checked={selected}
              aria-label={`Terminal theme: ${name}`}
            >
              <div className={styles.themeName} style={{ color: theme.foreground }}>
                {name}
              </div>
              {/* A slice of the palette, so the theme can be previewed at a glance. */}
              <div className={styles.themeColors}>
                {[theme.red, theme.green, theme.yellow, theme.blue, theme.magenta, theme.cyan].map(
                  (c, i) => (
                    <div
                      key={i}
                      className={styles.themeColor}
                      style={{ background: c ?? 'transparent' }}
                    />
                  ),
                )}
              </div>
            </button>
          );
        })}
      </div>
      <div className={styles.hint}>
        {selectedTheme ? (
          <>
            <button
              type="button"
              className={styles.resetLink}
              onClick={() => onSelect(projectId, null)}
              aria-label="Reset terminal theme to default"
            >
              Reset to default
            </button>{' '}
            (currently <code className={styles.hintCode}>{selectedTheme}</code>)
          </>
        ) : (
          <>
            Using default <code className={styles.hintCode}>{globalTheme}</code>
          </>
        )}
      </div>
    </div>
  );
}
