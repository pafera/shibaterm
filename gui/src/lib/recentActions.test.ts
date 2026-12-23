import { describe, it, expect, beforeEach } from 'vitest';
import { SHORTCUT_ACTIONS } from './keybindings';
import {
  RECENT_ACTIONS_LIMIT,
  readRecentActions,
  sanitizeActionIds,
  withRecentAction,
  writeRecentActions,
} from './recentActions';
import { useUiStore } from '../stores/ui';

const ids = SHORTCUT_ACTIONS.map((a) => a.id);

describe('recentActions', () => {
  beforeEach(() => {
    window.localStorage.clear();
    useUiStore.setState({ recentActionIds: [] });
  });

  it('moves a repeat use to the front instead of duplicating it', () => {
    let recent = withRecentAction([], ids[0]);
    recent = withRecentAction(recent, ids[1]);
    recent = withRecentAction(recent, ids[0]);
    expect(recent).toEqual([ids[0], ids[1]]);
  });

  it('caps the list at the number the menu shows', () => {
    const recent = ids.slice(0, 8).reduce<typeof ids>((acc, id) => withRecentAction(acc, id), []);
    expect(recent).toHaveLength(RECENT_ACTIONS_LIMIT);
    // Newest first: the last one recorded leads.
    expect(recent[0]).toBe(ids[7]);
  });

  it('drops ids no build of the app has, so a downgrade leaves no dead rows', () => {
    expect(sanitizeActionIds([ids[0], 'summon_dragon', 7, null, ids[0]])).toEqual([ids[0]]);
  });

  it('round-trips through localStorage', () => {
    writeRecentActions([ids[2], ids[1]]);
    expect(readRecentActions()).toEqual([ids[2], ids[1]]);
  });

  it('degrades to no history rather than throwing on unreadable storage', () => {
    window.localStorage.setItem('shibaterm.actions.recent', '{not json');
    expect(readRecentActions()).toEqual([]);
  });

  it('persists what the store records, so a relaunch shows it', () => {
    useUiStore.getState().noteActionUsed(ids[3]);
    expect(readRecentActions()).toEqual([ids[3]]);
  });
});
