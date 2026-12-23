import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import SidebarSearch from './SidebarSearch';
import { SIDEBAR_KEYS } from '../../lib/shortcutReference';

type Props = Parameters<typeof SidebarSearch>[0];

function setup(overrides: Partial<Props> = {}) {
  const handlers = { onSearchChange: vi.fn(), onSearchingChange: vi.fn() };
  render(<SidebarSearch search="" searching={false} {...handlers} {...overrides} />);
  return handlers;
}

describe('SidebarSearch', () => {
  it('labels the placeholder with the actual filter key, not a stale one', () => {
    setup();

    // The real handler (useSidebarShortcuts) binds SIDEBAR_KEYS.filter, which
    // is `/`, not `⌘K` — a hard-coded label can silently drift from it.
    expect(screen.getByRole('button', { name: 'Open project filter' }).textContent).toBe(
      `${SIDEBAR_KEYS.filter} filter...`,
    );
  });

  it('opens the filter from its collapsed placeholder', () => {
    const handlers = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Open project filter' }));
    expect(handlers.onSearchingChange).toHaveBeenCalledWith(true);
  });

  it('reports each keystroke while open', () => {
    const handlers = setup({ searching: true });

    fireEvent.change(screen.getByRole('textbox', { name: 'Filter projects' }), {
      target: { value: 'shiba' },
    });
    expect(handlers.onSearchChange).toHaveBeenCalledWith('shiba');
  });

  it('clears the filter as well as closing it on Escape', () => {
    const handlers = setup({ searching: true, search: 'shiba' });

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter projects' }), { key: 'Escape' });
    // Closing without clearing would leave the project list filtered by a term
    // that is no longer displayed anywhere.
    expect(handlers.onSearchingChange).toHaveBeenCalledWith(false);
    expect(handlers.onSearchChange).toHaveBeenCalledWith('');
  });

  it('collapses on blur only when nothing is being filtered', () => {
    const handlers = setup({ searching: true });

    fireEvent.blur(screen.getByRole('textbox', { name: 'Filter projects' }));
    expect(handlers.onSearchingChange).toHaveBeenCalledWith(false);
  });

  it('stays open on blur while a filter is active', () => {
    // Collapsing here would hide the reason the project list is short.
    const handlers = setup({ searching: true, search: 'shiba' });

    fireEvent.blur(screen.getByRole('textbox', { name: 'Filter projects' }));
    expect(handlers.onSearchingChange).not.toHaveBeenCalled();
  });
});
