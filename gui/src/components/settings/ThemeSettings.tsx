import { CHROME_THEMES, terminalThemeMatching } from '../../themes';
import { Helper, SectionHeader } from './controls';
import styles from '../SettingsPanel.module.css';

interface ThemeSettingsProps {
  selected: string;
  onSelect: (name: string) => void;
  /** The app-wide terminal palette, so the match affordance can say what it would change. */
  terminalTheme: string;
  onSelectTerminalTheme: (name: string) => void;
}

/** Prebuilt chrome themes, previewed as a two-band swatch plus accent chips. */
export default function ThemeSettings({
  selected,
  onSelect,
  terminalTheme,
  onSelectTerminalTheme,
}: ThemeSettingsProps) {
  // Terminal and chrome themes are independent palettes, so they can drift out of sync.
  const match = terminalThemeMatching(selected);
  return (
    <>
      <SectionHeader title="THEME" />
      <Helper>Pick a prebuilt theme or customize individual colors below.</Helper>
      {match !== null && match !== terminalTheme && (
        <div className={styles.settingRow}>
          <span className={styles.rowLabel}>
            Terminal colors are <code>{terminalTheme}</code>
          </span>
          <button
            type="button"
            className={styles.compactButton}
            onClick={() => onSelectTerminalTheme(match)}
          >
            Match to {match}
          </button>
        </div>
      )}
      <div className={styles.themeGrid} role="group" aria-label="Theme">
        {Object.entries(CHROME_THEMES).map(([name, theme]) => (
          <button
            key={name}
            type="button"
            className={styles.themeCard}
            aria-pressed={selected === name}
            aria-label={`Theme: ${name}`}
            onClick={() => onSelect(name)}
          >
            <span className={styles.themeCardPreview}>
              <span className={styles.themeCardPreviewTop} style={{ background: theme.bgDeep }} />
              <span className={styles.themeCardPreviewBottom} style={{ background: theme.bgBar }} />
            </span>
            <span className={styles.themeCardLabel}>
              <span className={styles.themeCardName}>{name}</span>
              {name.includes('Light') && <span className={styles.themeCardTag}>LIGHT</span>}
            </span>
            <span className={styles.themeCardColors}>
              {[
                theme.accentPrimary,
                theme.accentSelected,
                theme.hoverBg,
                theme.statusWaiting,
                theme.statusInfo,
                theme.statusFavorite,
                theme.statusError,
                theme.statusInactive,
              ].map((c, i) => (
                <span key={i} className={styles.themeCardColor} style={{ background: c }} />
              ))}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}
