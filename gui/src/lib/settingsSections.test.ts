import { describe, it, expect } from 'vitest';
import { IMMEDIATE_SAVE_NOTE, settingsFooterNote } from './settingsSections';

describe('settingsFooterNote', () => {
  it('shows only the discard note when dirty and nothing immediate-save was touched', () => {
    expect(settingsFooterNote(true, false)).toBe('Esc discards these edits');
  });

  it('shows only the immediate-save note when clean', () => {
    expect(settingsFooterNote(false, false)).toBe(IMMEDIATE_SAVE_NOTE);
    // Still true even if something immediate-save-flavoured was touched: it
    // already saved, so there is nothing left to warn about losing.
    expect(settingsFooterNote(false, true)).toBe(IMMEDIATE_SAVE_NOTE);
  });

  // The bug: a Storage purge, then editing Appearance, used to lose the
  // reminder that the purge already saved because `dirty` alone picked the
  // message.
  it('shows both notes when dirty and an immediate-save section was touched', () => {
    const note = settingsFooterNote(true, true);
    expect(note).toContain('Esc discards these edits');
    expect(note).toContain(IMMEDIATE_SAVE_NOTE);
  });
});
