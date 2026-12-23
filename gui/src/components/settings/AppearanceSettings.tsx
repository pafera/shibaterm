import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AppearanceConfig } from '../../types';
import { TERMINAL_THEMES } from '../../themes';
import { fontChoices } from '../../lib/fontChoices';
import {
  Helper,
  RowLabel,
  SectionHeader,
  Segmented,
  SettingRow,
  Stepper,
  Toggle,
} from './controls';
import styles from '../SettingsPanel.module.css';

const SCROLLBACK_OPTIONS = [
  { label: '1k', value: 1000 },
  { label: '5k', value: 5000 },
  { label: '10k', value: 10000 },
  { label: '20k', value: 20000 },
  { label: '∞', value: 0 },
];

const CURSOR_OPTIONS = [
  { label: 'Block', value: 'block' as const },
  { label: 'Bar', value: 'bar' as const },
  { label: 'Under', value: 'underline' as const },
];

/**
 * xterm nudges a foreground toward the opposite of its background until the
 * pair clears this ratio. `1` is xterm's own default and disables the nudge;
 * `3` is the WCAG large-text floor and the shipped default; `4.5` is the AA
 * floor for body text, which is as high as a terminal theme can go without
 * repainting the user's palette.
 */
const CONTRAST_OPTIONS = [
  { label: 'Off', value: 1 },
  { label: '2', value: 2 },
  { label: '3', value: 3 },
  { label: '4.5', value: 4.5 },
];

interface AppearanceSettingsProps {
  appearance: AppearanceConfig;
  onChange: (patch: Partial<AppearanceConfig>) => void;
}

/** Font, terminal palette, cursor, scrollback, selection, and input sections. */
export default function AppearanceSettings({ appearance, onChange }: AppearanceSettingsProps) {
  // `null` until the backend answers, and if it can't.
  const [installedFonts, setInstalledFonts] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    invoke<string[]>('list_monospace_fonts')
      .then((fonts) => {
        // The dev-server mock answers unknown commands with `undefined`.
        if (live && Array.isArray(fonts)) setInstalledFonts(fonts);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const choices = useMemo(
    () => fontChoices(installedFonts, appearance.font_family),
    [installedFonts, appearance.font_family],
  );

  return (
    <>
      <SectionHeader title="FONT" first />
      <RowLabel>Installed family</RowLabel>
      <select
        value={appearance.font_family}
        onChange={(e) => onChange({ font_family: e.target.value })}
        className={styles.select}
        aria-label="Installed font family"
      >
        {choices.map((font) => (
          <option key={font.value} value={font.value}>
            {font.label}
          </option>
        ))}
      </select>
      <RowLabel>Custom CSS font stack</RowLabel>
      <input
        value={appearance.font_family}
        onChange={(e) => onChange({ font_family: e.target.value || 'monospace' })}
        placeholder='e.g. "Berkeley Mono", monospace'
        className={styles.textInput}
        aria-label="Custom CSS font stack"
      />
      <Helper tight>The chosen font applies to both the app chrome and the terminal.</Helper>

      <RowLabel>Size</RowLabel>
      <Stepper
        value={appearance.font_size}
        min={8}
        max={32}
        onChange={(font_size) => onChange({ font_size })}
        label="terminal font size"
        previewStyle={{ fontFamily: appearance.font_family, fontSize: appearance.font_size }}
      />

      <RowLabel>UI size</RowLabel>
      <Stepper
        value={appearance.ui_font_size}
        min={10}
        max={22}
        onChange={(ui_font_size) => onChange({ ui_font_size })}
        label="UI font size"
        previewStyle={{ fontSize: appearance.ui_font_size }}
        tight
      />
      <Helper>
        Scales sidebar, tab, panel, and settings text. Doesn't affect the terminal itself.
      </Helper>

      <SectionHeader title="TERMINAL COLORS" />
      <div className={styles.terminalThemeGrid} role="group" aria-label="Terminal colors">
        {Object.entries(TERMINAL_THEMES).map(([name, theme]) => (
          <div key={name} className={styles.terminalThemeCell}>
            <button
              type="button"
              className={styles.terminalSwatch}
              style={{ background: theme.background ?? '#000000' }}
              aria-pressed={appearance.terminal_theme === name}
              aria-label={`Terminal colors: ${name}`}
              onClick={() => onChange({ terminal_theme: name })}
            />
            <div className={styles.terminalSwatchLabel}>{name}</div>
          </div>
        ))}
      </div>

      <SectionHeader title="CURSOR" />
      <Segmented
        options={CURSOR_OPTIONS}
        value={appearance.cursor_style}
        onChange={(cursor_style) => onChange({ cursor_style })}
        groupLabel="Cursor style"
      />
      <SettingRow label="Blink">
        <Toggle
          label="Cursor blink"
          on={appearance.cursor_blink}
          onToggle={() => onChange({ cursor_blink: !appearance.cursor_blink })}
        />
      </SettingRow>

      <SectionHeader title="SCROLLBACK" />
      <Segmented
        options={SCROLLBACK_OPTIONS}
        value={appearance.scrollback_lines}
        onChange={(scrollback_lines) => onChange({ scrollback_lines })}
        groupLabel="Scrollback lines"
      />

      <SectionHeader title="SELECTION" />
      <SettingRow label="Copy on select">
        <Toggle
          label="Copy on select"
          on={appearance.copy_on_select}
          onToggle={() => onChange({ copy_on_select: !appearance.copy_on_select })}
        />
      </SettingRow>
      <Helper>
        Automatically copy text to the clipboard when you finish a mouse drag or keyboard selection
        in the terminal.
      </Helper>
      <SettingRow label="Normalize on copy">
        <Toggle
          label="Normalize on copy"
          on={appearance.normalize_on_copy}
          onToggle={() => onChange({ normalize_on_copy: !appearance.normalize_on_copy })}
        />
      </SettingRow>
      <Helper>
        Clean up terminal display artifacts when copying: rejoin wrapped paragraphs, strip panel
        borders, and collapse padding whitespace. Turn off to copy text exactly as rendered in the
        terminal.
      </Helper>

      <SectionHeader title="INPUT" />
      <SettingRow label="Shift+Enter / Ctrl+J insert newline">
        <Toggle
          label="Shift+Enter inserts newline"
          on={appearance.shift_enter_newline}
          onToggle={() => onChange({ shift_enter_newline: !appearance.shift_enter_newline })}
        />
      </SettingRow>
      <Helper>
        Send ESC+CR (the Alt+Enter sequence) for Shift+Enter and Ctrl+J so AI CLIs like Claude Code
        insert a literal newline instead of submitting the prompt. Turn off to send the default
        Enter / line-feed bytes.
      </Helper>

      <SectionHeader title="ACCESSIBILITY" />
      <Segmented
        options={CONTRAST_OPTIONS}
        value={appearance.minimum_contrast_ratio}
        onChange={(minimum_contrast_ratio) => onChange({ minimum_contrast_ratio })}
        groupLabel="Minimum contrast ratio"
      />
      <Helper>
        Raise a foreground colour that sits too close to its background until it clears this ratio,
        so dim CLI output stays legible on your theme. Off uses xterm's own default of 1, which lets
        a dim colour vanish entirely.
      </Helper>
      <SettingRow label="Screen reader mode">
        <Toggle
          label="Screen reader mode"
          on={appearance.screen_reader_mode}
          onToggle={() => onChange({ screen_reader_mode: !appearance.screen_reader_mode })}
        />
      </SettingRow>
      <Helper>
        Give every terminal a live region holding its recent output, so a screen reader can announce
        what the pane shows. Off by default because it costs a DOM write for every rendered row, and
        a terminal can render thousands a second — leave it off unless you use assistive technology.
        Session status changes are announced either way.
      </Helper>
      <SettingRow label="Use Option as Meta">
        <Toggle
          label="Use Option as Meta"
          on={appearance.option_as_meta}
          onToggle={() => onChange({ option_as_meta: !appearance.option_as_meta })}
        />
      </SettingRow>
      <Helper>
        Send Option as the Meta modifier, so Option+B and Option+F move by word in your shell and
        the AI CLIs&apos; Option chords work. Off, Option types the character it names (∫, ƒ, ∂).
      </Helper>
    </>
  );
}
