import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ProjectList, { projectForeground } from './ProjectList';
import type { Project } from '../../types';

const project = (id: number, name: string, overrides: Partial<Project> = {}): Project => ({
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
  ...overrides,
});

type Props = Parameters<typeof ProjectList>[0];

function setup(overrides: Partial<Props> = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onAddFavorite: vi.fn(),
    onNewSession: vi.fn(),
  };
  const result = render(
    <ProjectList
      projects={[project(1, 'shibaterm'), project(2, 'starling')]}
      duplicateNames={new Set()}
      favoriteProjectIds={[]}
      selectedProjectId={null}
      {...handlers}
      {...overrides}
    />,
  );
  return { ...result, handlers };
}

describe('ProjectList', () => {
  it('picks dark text on a light project colour', () => {
    // The custom picker accepts any hex, so a row's own colour cannot assume
    // the stylesheet's light foreground is legible on it.
    expect(projectForeground('#5b8def')).toBe('#0b1220');
    expect(projectForeground('#000033')).toBe('#e2e8f0');
  });

  it('leaves the colour to the stylesheet when the project has none', () => {
    expect(projectForeground(null)).toBeUndefined();
  });

  it('paints the chosen foreground on the row text', () => {
    setup({ projects: [project(1, 'shibaterm', { bg_color: '#5b8def' })] });

    const name = screen.getByText('shibaterm');
    expect(name).toHaveStyle({ color: '#0b1220' });
  });

  it('lists every project and routes a click to selection', () => {
    const { handlers } = setup();

    const list = screen.getByRole('list', { name: 'Projects' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Select project: starling' }));
    expect(handlers.onSelect).toHaveBeenCalledWith(2);
  });

  it('offers a new session above the list', () => {
    const { handlers } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Create new session' }));
    expect(handlers.onNewSession).toHaveBeenCalledTimes(1);
  });

  it('marks the selected project for assistive tech, not only by colour', () => {
    setup({ selectedProjectId: 2 });

    expect(screen.getByRole('button', { name: 'Select project: starling' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Select project: shibaterm' })).not.toHaveAttribute(
      'aria-current',
    );
  });

  // Two checkouts of the same repository are otherwise two identical rows.
  it('disambiguates a duplicated name with its parent directory', () => {
    setup({
      projects: [project(1, 'shibaterm'), project(2, 'shibaterm', { path: '/tmp/wt/shibaterm' })],
      duplicateNames: new Set(['shibaterm']),
    });

    expect(screen.getByText('~/repos')).toBeInTheDocument();
    expect(screen.getByText('/tmp/wt')).toBeInTheDocument();
  });

  it('leaves the subtitle off when a name is unique', () => {
    setup();
    expect(screen.queryByText('~/repos')).not.toBeInTheDocument();
  });

  describe('the favourite toggle', () => {
    it('adds a project that is not yet a favourite', () => {
      const { handlers } = setup();

      const star = screen.getByRole('button', { name: 'Add favorite: shibaterm' });
      expect(star).toBeEnabled();
      fireEvent.click(star);
      expect(handlers.onAddFavorite).toHaveBeenCalledWith(1);
    });

    // Kept in the DOM rather than hidden so the control does not appear and
    // disappear under a keyboard user's Tab order; removal lives in the
    // Favourites section, which is the only place that offers it.
    it('goes inert once the project is already favourited', () => {
      const { handlers } = setup({ favoriteProjectIds: [1] });

      const star = screen.getByRole('button', { name: 'Favorite: shibaterm' });
      expect(star).toBeDisabled();
      expect(star).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(star);
      expect(handlers.onAddFavorite).not.toHaveBeenCalled();
    });
  });

  describe('the row background', () => {
    it('leaves the stylesheet alone for a project with no colour', () => {
      const { container } = setup();
      // An explicit `background` here would override the hover and selected
      // rules rather than compose with them.
      expect(container.querySelector('[style*="background"]')).toBeNull();
    });

    it('shows the user colour on its own when the row is not selected', () => {
      const { container } = setup({ projects: [project(1, 'a', { bg_color: '#ff0000' })] });
      expect(container.querySelector('[style*="background"]')).toHaveStyle({
        background: '#ff0000',
      });
    });

    it('stacks the selection tint over the user colour so the row reads as both', () => {
      const { container } = setup({
        projects: [project(1, 'a', { bg_color: '#ff0000' })],
        selectedProjectId: 1,
      });
      const style = container.querySelector<HTMLElement>('[style*="background"]')!.style.background;
      expect(style).toContain('linear-gradient');
      expect(style).toContain('var(--ui-selection-bg)');
    });
  });
});
