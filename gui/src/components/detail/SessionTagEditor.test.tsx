import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import SessionTagEditor from './SessionTagEditor';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import type { Session } from '../../types';

const session = (tags: string | null): Session =>
  ({ id: 42, project_id: 1, tool: 'claude-code', status: 'active', tags }) as unknown as Session;

const tagCalls = () =>
  invokeMock.mock.calls.filter(([cmd]) => cmd === 'set_session_tags').map(([, args]) => args.tags);

const storedTags = () => useDomainStore.getState().sessions.find((s) => s.id === 42)?.tags ?? null;

function setup(tags: string | null = null) {
  const row = session(tags);
  useDomainStore.setState({ sessions: [row] });
  return render(<SessionTagEditor session={row} />);
}

/**
 * Type `text` into the tag input, opening it first if it is closed.
 *
 * Conditional because Enter deliberately leaves the field open — adding
 * several tags in a row is the common case, and closing after each would
 * make it three clicks instead of one.
 */
function type(text: string) {
  const open = screen.queryByRole('button', { name: 'Add a tag' });
  if (open) fireEvent.click(open);
  // `combobox`, not `textbox`: the `list` attribute (the suggestions
  // datalist) changes the input's implicit role.
  const input = screen.getByRole('combobox', { name: 'New tag' });
  fireEvent.change(input, { target: { value: text } });
  return input;
}

describe('SessionTagEditor', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockImplementation((cmd: string, args: { tags?: string[] }) =>
      cmd === 'set_session_tags' ? Promise.resolve(args.tags ?? []) : Promise.resolve([]),
    );
    useUiStore.setState({ inAppNotifications: [] });
  });

  it('shows the session’s existing tags', () => {
    setup('auth-refactor,wip');
    expect(screen.getByText('auth-refactor')).toBeInTheDocument();
    expect(screen.getByText('wip')).toBeInTheDocument();
  });

  it('adds a tag on Enter, canonicalised', () => {
    setup();
    fireEvent.keyDown(type('Auth Refactor'), { key: 'Enter' });
    expect(tagCalls()).toEqual([['auth-refactor']]);
  });

  // Comma is the column's separator, so it reads as "next tag" rather than as
  // a character the tag could contain.
  it('treats a comma as the end of a tag', () => {
    setup();
    fireEvent.keyDown(type('wip'), { key: ',' });
    expect(tagCalls()).toEqual([['wip']]);
  });

  it('removes a tag', () => {
    setup('auth,wip');
    fireEvent.click(screen.getByRole('button', { name: 'Remove tag auth' }));
    expect(tagCalls()).toEqual([['wip']]);
  });

  it('takes the last chip on Backspace in an empty field', () => {
    setup('auth,wip');
    fireEvent.keyDown(type(''), { key: 'Backspace' });
    expect(tagCalls()).toEqual([['auth']]);
  });

  it('ignores a duplicate and an unusable tag', () => {
    setup('auth');
    fireEvent.keyDown(type('Auth'), { key: 'Enter' });
    fireEvent.keyDown(type('---'), { key: 'Enter' });
    expect(tagCalls()).toEqual([]);
  });

  it('drops the draft on Escape', () => {
    setup();
    fireEvent.keyDown(type('wip'), { key: 'Escape' });
    expect(tagCalls()).toEqual([]);
  });

  // The tag is written to the store before the round trip, so the chip appears
  // on the keystroke that added it.
  it('shows the chip before the backend answers', () => {
    let resolve: (v: string[]) => void = () => {};
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'set_session_tags'
        ? new Promise<string[]>((r) => (resolve = r))
        : Promise.resolve([]),
    );
    setup();
    fireEvent.keyDown(type('wip'), { key: 'Enter' });
    expect(storedTags()).toBe('wip');
    resolve(['wip']);
  });

  // A tag that looks saved and is not would be found by nothing later, with
  // no sign anything went wrong.
  it('puts the old list back and says so when the save fails', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'set_session_tags' ? Promise.reject(new Error('disk full')) : Promise.resolve([]),
    );
    setup('auth');
    fireEvent.keyDown(type('wip'), { key: 'Enter' });
    await waitFor(() => expect(storedTags()).toBe('auth'));
    expect(useUiStore.getState().inAppNotifications[0]?.title).toContain('tags');
  });

  it('applies the backend’s canonical answer over the optimistic write', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'set_session_tags' ? Promise.resolve(['auth-refactor']) : Promise.resolve([]),
    );
    setup();
    fireEvent.keyDown(type('auth refactor'), { key: 'Enter' });
    await waitFor(() => expect(storedTags()).toBe('auth-refactor'));
  });
});
