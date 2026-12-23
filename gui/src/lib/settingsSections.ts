/**
 * The settings drawer's sections, in render order — what the nav rail
 * renders, what a deep-link names, what the panel wraps each block in.
 * Order matters (e.g. dollar figure before rates, export before delete).
 * `SettingsPanel.test.tsx` asserts every id here has a matching anchor and
 * vice versa.
 */
export type SettingsSectionId =
  | 'appearance'
  | 'shortcuts'
  | 'notifications'
  | 'theme'
  | 'colors'
  | 'integrations'
  | 'diagnostics'
  | 'backup'
  | 'privacy'
  | 'security'
  | 'dormancy'
  | 'cost'
  | 'storage'
  | 'advanced';

export interface SettingsSection {
  id: SettingsSectionId;
  /** Rail label. Short — the rail is a column, not a heading. */
  label: string;
}

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'shortcuts', label: 'Shortcuts' },
  { id: 'notifications', label: 'Notifications' },
  { id: 'theme', label: 'Theme' },
  { id: 'colors', label: 'UI colours' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'backup', label: 'Backup' },
  { id: 'privacy', label: 'Privacy' },
  { id: 'security', label: 'Security' },
  { id: 'dormancy', label: 'Automation' },
  // Billing (what a dollar means), Pricing (per-model rates) and Budgets
  // (ceilings) are one nav entry: they are read together, and a ceiling set
  // under the wrong billing mode is a cross-panel mistake a split rail hid.
  { id: 'cost', label: 'Cost' },
  { id: 'storage', label: 'Storage' },
  { id: 'advanced', label: 'Advanced' },
] as const;

/** DOM id of a section's anchor. One function so the rail and the panel agree. */
export function settingsAnchorId(id: SettingsSectionId): string {
  return `settings-section-${id}`;
}

/**
 * Sections whose edits are held in the store and written when the drawer
 * closes — the ones a discard can actually take back. The rest write
 * through immediately (destructive/immediate actions: an export already
 * wrote a file, a purge already deleted rows), and the drawer says so.
 */
export const REVERTIBLE_SECTIONS: readonly SettingsSectionId[] = [
  'appearance',
  'shortcuts',
  'notifications',
  'theme',
  'colors',
];

/** The immediate-save sections the footer names — kept as one string so the
 * "both notes" case can't restate it differently from the "clean" case. */
export const IMMEDIATE_SAVE_NOTE =
  'Backup, Storage, Pricing, Billing, Budgets and Automation save as you change them';

/**
 * The footer's reminder text. Whether an edit is pending (`dirty`) and
 * whether an immediate-save section was touched this session are
 * independent — a Storage purge followed by an Appearance edit is both — so
 * neither can be inferred from the other, and both notes show together
 * rather than the touched one being silently dropped.
 */
export function settingsFooterNote(dirty: boolean, immediateSectionTouched: boolean): string {
  if (!dirty) return IMMEDIATE_SAVE_NOTE;
  return immediateSectionTouched
    ? `Esc discards these edits. ${IMMEDIATE_SAVE_NOTE}`
    : 'Esc discards these edits';
}
