import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PaletteItem } from './types';

const h = vi.hoisted(() => ({
  items: [] as PaletteItem[],
}));

// The item hook subscribes to the whole domain store and runs a debounced
// backend transcript search; neither is what these tests are about.
vi.mock('./useCommandPaletteItems', () => ({
  useCommandPaletteItems: () => h.items,
}));

import CommandPalette from './CommandPalette';
import { useUiStore } from '../../stores/ui';

const banners = () => useUiStore.getState().inAppNotifications;

function renderPalette(props: Partial<{ initialQuery: string }> = {}) {
  return render(
    <CommandPalette
      open
      onClose={() => {}}
      onOpenSettings={() => {}}
      onNewSession={() => {}}
      onFanOut={() => {}}
      onShowTutorial={() => {}}
      onStartTour={() => {}}
      onSearchHistory={() => {}}
      onSearchFailedThisWeek={() => {}}
      onFork={() => {}}
      onSplitPane={() => {}}
      onOpenPromptTemplates={() => {}}
      onOpenBroadcast={() => {}}
      {...props}
    />,
  );
}

describe('CommandPalette — running an item', () => {
  beforeEach(() => {
    // jsdom implements no layout, so it ships no scrollIntoView; the palette
    // calls it to keep the highlighted row in view.
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useUiStore.setState({ inAppNotifications: [] });
  });

  it('surfaces a failed action, which the closed palette cannot show', async () => {
    // The palette closes before the action runs, so a failed resume is
    // otherwise indistinguishable from having picked a row that does nothing.
    h.items = [
      {
        id: 'session-1',
        group: 'session',
        label: 'Resume claude-code',
        run: () => Promise.reject(new Error('claude: not found')),
      },
    ];
    renderPalette();

    await act(async () => {
      fireEvent.click(screen.getByText('Resume claude-code'));
    });

    expect(banners().map((n) => n.title)).toEqual(['Failed to run "Resume claude-code"']);
    expect(banners()[0].body).toContain('claude: not found');
  });

  it('stays silent when the action succeeds', async () => {
    h.items = [
      {
        id: 'cmd-1',
        group: 'command',
        label: 'New Session',
        run: () => {},
      },
    ];
    renderPalette();

    await act(async () => {
      fireEvent.click(screen.getByText('New Session'));
    });

    expect(banners()).toEqual([]);
  });
});

describe('CommandPalette — accessibility', () => {
  it('names its dialog', () => {
    renderPalette();
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });
});

describe('CommandPalette — seeded query', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    h.items = [];
  });

  it('opens pre-filled when a caller seeds a query, e.g. a file: search from the git panel', () => {
    renderPalette({ initialQuery: 'file:src/pty_manager.rs' });
    expect(screen.getByRole('combobox')).toHaveValue('file:src/pty_manager.rs');
  });

  it('opens empty when no query is seeded, same as before this existed', () => {
    renderPalette();
    expect(screen.getByRole('combobox')).toHaveValue('');
  });
});
