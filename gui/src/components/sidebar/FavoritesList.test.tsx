import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import FavoritesList from './FavoritesList';
import type { Project } from '../../types';

const project = (id: number, name: string): Project => ({
  id,
  name,
  path: `/Users/sam/repos/${name}`,
  bg_color: null,
  terminal_theme: null,
  discovered: false,
  auto_accept: false,
  transcripts_enabled: null,
  notifications_mode: null,
  created_at: null,
  updated_at: null,
  workspace: null,
  archived: false,
});

type Props = Parameters<typeof FavoritesList>[0];

function setup(overrides: Partial<Props> = {}) {
  const handlers = { onOpen: vi.fn(), onRemove: vi.fn() };
  const result = render(
    <FavoritesList
      favoriteProjectIds={[1, 2]}
      projectById={
        new Map([
          [1, project(1, 'shibaterm')],
          [2, project(2, 'starling')],
        ])
      }
      {...handlers}
      {...overrides}
    />,
  );
  return { ...result, handlers };
}

describe('FavoritesList', () => {
  it('lists each favourite with the directory it points at', () => {
    setup();

    const list = screen.getByRole('list', { name: 'Favorites' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getAllByText('~/repos')).toHaveLength(2);
  });

  it.each([
    ['open', 'Open favorite: starling', 'onOpen' as const],
    ['remove', 'Remove favorite: starling', 'onRemove' as const],
  ])('routes the %s affordance to its handler', (_label, name, handler) => {
    const { handlers } = setup();

    fireEvent.click(screen.getByRole('button', { name }));
    expect(handlers[handler]).toHaveBeenCalledWith(2);
  });

  // The section heading would otherwise sit above nothing on a fresh install.
  it('renders nothing at all when there are no favourites', () => {
    const { container } = setup({ favoriteProjectIds: [] });
    expect(container).toBeEmptyDOMElement();
  });

  // A favourite id can outlive its project — a delete elsewhere, a refresh that
  // dropped the row. Skipping it beats rendering a row labelled "undefined".
  it('skips a favourite whose project is gone without dropping the rest', () => {
    setup({ favoriteProjectIds: [1, 404, 2] });

    expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2);
  });
});
