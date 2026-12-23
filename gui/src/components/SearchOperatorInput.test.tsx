import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import SearchOperatorInput from './SearchOperatorInput';

/** A minimal controlled wrapper, mirroring how `SearchView`/`CommandPalette` use it. */
function Controlled(props: { initial?: string; onKeyDown?: (e: React.KeyboardEvent) => void }) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <SearchOperatorInput
      value={value}
      onChange={setValue}
      onKeyDown={props.onKeyDown}
      aria-label="Search"
    />
  );
}

const input = (): HTMLInputElement => screen.getByLabelText('Search');

describe('SearchOperatorInput', () => {
  it('suggests operators once a word matching a filter key prefix is typed', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    expect(screen.getByRole('option', { name: /project:/ })).toBeInTheDocument();
  });

  it('shows nothing for a phrase matching no operator', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'fix the bug' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows nothing once a colon has been typed', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'project:shiba' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('inserts the operator on Enter and replaces the partial word', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(input()).toHaveValue('project: ');
  });

  it.each(['Enter', 'Tab'])('ignores the %s that commits an IME composition', (key) => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'fi' } });
    // The commit keystroke belongs to the IME, not the list: applying a
    // suggestion here would replace the just-committed text with `file:`.
    fireEvent.keyDown(input(), { key, isComposing: true });
    expect(input()).toHaveValue('fi');
  });

  it('cycles the active option with ArrowDown, wrapping past the end', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 't' } });
    const options = screen.getAllByRole('option');
    expect(options.length).toBeGreaterThan(1);

    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');

    // Wraps back to the first after cycling past the last.
    for (let i = 0; i < options.length - 1; i++) {
      fireEvent.keyDown(input(), { key: 'ArrowDown' });
    }
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
  });

  it('inserts whichever option ArrowUp/ArrowDown landed on, not just the first', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 't' } });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    const secondToken = screen.getAllByRole('option')[1].querySelector('code')?.textContent;
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(input()).toHaveValue(`${secondToken} `);
  });

  it('closes the list on Escape without changing the value', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.keyDown(input(), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(input()).toHaveValue('pro');
  });

  it('does not reopen for the same word right after Escape dismisses it', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.keyDown(input(), { key: 'Escape' });
    // Re-fire the identical change (e.g. a caret move); still dismissed.
    fireEvent.change(input(), { target: { value: 'pro' } });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('reopens once the word actually changes after a dismissal', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.keyDown(input(), { key: 'Escape' });
    fireEvent.change(input(), { target: { value: 'proj' } });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('applies an option clicked with the mouse', () => {
    render(<Controlled />);
    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.mouseDown(screen.getByRole('option', { name: /project:/ }));
    expect(input()).toHaveValue('project: ');
  });

  it('forwards keys to the caller only while the list is closed', () => {
    const onKeyDown = vi.fn();
    render(<Controlled onKeyDown={onKeyDown} />);

    fireEvent.change(input(), { target: { value: 'pro' } });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(onKeyDown).not.toHaveBeenCalled();

    fireEvent.change(input(), { target: { value: 'fix the bug' } });
    fireEvent.keyDown(input(), { key: 'ArrowDown' });
    expect(onKeyDown).toHaveBeenCalled();
  });
});
