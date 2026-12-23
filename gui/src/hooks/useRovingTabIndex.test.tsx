import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useRovingTabIndex } from './useRovingTabIndex';

function List({ count, orientation }: { count: number; orientation?: 'vertical' | 'grid' }) {
  const roved = useRovingTabIndex(count, orientation);
  return (
    <div>
      {Array.from({ length: count }, (_, i) => (
        <button key={i} type="button" {...roved.itemProps(i)}>
          {`row ${i}`}
        </button>
      ))}
    </div>
  );
}

const stops = () => screen.getAllByRole('button').map((b) => b.getAttribute('tabindex'));

describe('useRovingTabIndex', () => {
  /// The failure it exists to fix: a forty-project sidebar was one Tab stop per
  /// row, so reaching the terminal took eighty presses.
  it('gives the whole list one tab stop', () => {
    render(<List count={4} />);
    expect(stops()).toEqual(['0', '-1', '-1', '-1']);
  });

  it('moves the stop and the focus with the arrows', () => {
    render(<List count={3} />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'ArrowDown' });
    expect(stops()).toEqual(['-1', '0', '-1']);
    expect(document.activeElement?.textContent).toBe('row 1');
  });

  /// Clamped, not wrapped: arriving back at the top from the bottom reads as
  /// "nothing happened", and the ends are where Tab is meant to take over.
  it('clamps at both ends', () => {
    render(<List count={2} />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'ArrowUp' });
    expect(stops()).toEqual(['0', '-1']);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByText('row 1'), { key: 'ArrowDown' });
    expect(stops()).toEqual(['-1', '0']);
  });

  it('jumps to the ends with Home and End', () => {
    render(<List count={5} />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'End' });
    expect(stops()).toEqual(['-1', '-1', '-1', '-1', '0']);
    fireEvent.keyDown(screen.getByText('row 4'), { key: 'Home' });
    expect(stops()).toEqual(['0', '-1', '-1', '-1', '-1']);
  });

  it('takes both axes in a grid and only one in a list', () => {
    const { unmount } = render(<List count={3} orientation="grid" />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'ArrowRight' });
    expect(stops()).toEqual(['-1', '0', '-1']);
    unmount();

    render(<List count={3} />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'ArrowRight' });
    // Left/Right belong to the text cursor in a vertical list.
    expect(stops()).toEqual(['0', '-1', '-1']);
  });

  /// A click into the middle has to move the stop with it, or Tab-out-and-back
  /// returns the user to row 0 instead of where they were.
  it('follows focus that arrives from a click', () => {
    render(<List count={3} />);
    fireEvent.focus(screen.getByText('row 2'));
    expect(stops()).toEqual(['-1', '-1', '0']);
  });

  /// A list that shrank under the active index would leave the tab stop on a
  /// row that no longer exists — and the list with no tab stop at all.
  it('re-homes when the list shrinks past the active row', () => {
    const { rerender } = render(<List count={5} />);
    fireEvent.keyDown(screen.getByText('row 0'), { key: 'End' });
    rerender(<List count={2} />);
    expect(stops()).toEqual(['-1', '0']);
  });

  it('does nothing with an empty list', () => {
    render(<List count={0} />);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});
