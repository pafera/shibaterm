import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

import { useSidebarShortcuts } from './useSidebarShortcuts';
import { useUiStore } from '../stores/ui';
import { useDomainStore } from '../stores/domain';
import type { Session } from '../types';

const session: Session = {
  id: 7,
  project_id: 10,
  tool: 'claude-code',
  pane_id: null,
  pid: null,
  cwd: '/repos/x',
  bg_color: null,
  started_at: '2026-01-01T00:00:00Z',
  ended_at: null,
  status: 'active',
  external_id: null,
  title: null,
  exit_code: null,
  tab_position: 0,
  auto_accept: false,
  input_tokens: 0,
  output_tokens: 0,
  cached_tokens: 0,
  cache_write_tokens: 0,
  subagent_tokens: 0,
  model: null,
  git_branch: null,
  git_head_start: null,
  parent_session_id: null,
  remote_host: null,
  fan_out_group: null,
  tags: null,
  transcript_missing: false,
  pending_approval: null,
};

/** Dispatch on `document`, which is where the hook binds. */
function press(key: string, init: Partial<KeyboardEventInit> & { target?: Element } = {}) {
  const { target, ...rest } = init;
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...rest });
  act(() => {
    (target ?? document.body).dispatchEvent(event);
  });
  return event;
}

function setup() {
  const handlers = {
    onOpenSearch: vi.fn(),
    onOpenColorPicker: vi.fn(),
    onResumeSession: vi.fn(),
    onSpawnProjectShell: vi.fn(async () => {}),
    onSpawnSessionShell: vi.fn(async () => undefined),
  };
  const view = renderHook(() => useSidebarShortcuts(handlers));
  return { handlers, view };
}

describe('useSidebarShortcuts', () => {
  beforeEach(() => {
    useDomainStore.setState({ sessions: [session] });
    useUiStore.setState({ selection: { kind: 'none' }, inAppNotifications: [] });
    document.body.replaceChildren();
  });

  it('opens the filter on "/" whatever is selected', () => {
    const { handlers } = setup();

    const event = press('/');

    expect(handlers.onOpenSearch).toHaveBeenCalledTimes(1);
    // "/" types a character; without preventDefault it would also land in
    // whatever the filter input is about to become.
    expect(event.defaultPrevented).toBe(true);
  });

  describe('with a project selected', () => {
    beforeEach(() => {
      useUiStore.setState({ selection: { kind: 'project', id: 10 } });
    });

    it('opens the colour picker on "c"', () => {
      const { handlers } = setup();

      press('c');
      expect(handlers.onOpenColorPicker).toHaveBeenCalledWith(10);
    });

    it('spawns a shell in the project on "t"', () => {
      const { handlers } = setup();

      press('t');
      expect(handlers.onSpawnProjectShell).toHaveBeenCalledWith(10);
    });

    it('reports a failed spawn rather than dropping the rejection', async () => {
      const { handlers } = setup();
      handlers.onSpawnProjectShell.mockRejectedValueOnce(new Error('no pty'));

      press('t');

      await vi.waitFor(() =>
        expect(useUiStore.getState().inAppNotifications).toContainEqual(
          expect.objectContaining({ title: 'Failed to open shell' }),
        ),
      );
    });

    it('ignores Enter, which has no meaning for a project row', () => {
      const { handlers } = setup();

      press('Enter');
      expect(handlers.onResumeSession).not.toHaveBeenCalled();
    });
  });

  describe('with a session selected', () => {
    beforeEach(() => {
      useUiStore.setState({ selection: { kind: 'session', id: 7 } });
    });

    it('resumes it on Enter', () => {
      const { handlers } = setup();

      press('Enter');
      expect(handlers.onResumeSession).toHaveBeenCalledWith(session);
    });

    it('does nothing on Enter when the selection outlived its session', () => {
      // A selection can point at a row a refresh has since dropped.
      useUiStore.setState({ selection: { kind: 'session', id: 404 } });
      const { handlers } = setup();

      press('Enter');
      expect(handlers.onResumeSession).not.toHaveBeenCalled();
    });

    it('spawns a supporting shell on "t"', () => {
      const { handlers } = setup();

      press('t');
      expect(handlers.onSpawnSessionShell).toHaveBeenCalledWith(7);
    });

    it('reports a failed supporting-shell spawn', async () => {
      const { handlers } = setup();
      handlers.onSpawnSessionShell.mockRejectedValueOnce(new Error('no pty'));

      press('t');

      await vi.waitFor(() =>
        expect(useUiStore.getState().inAppNotifications).toContainEqual(
          expect.objectContaining({ title: 'Failed to spawn shell' }),
        ),
      );
    });

    it('ignores "c", which has no meaning for a session row', () => {
      const { handlers } = setup();

      press('c');
      expect(handlers.onOpenColorPicker).not.toHaveBeenCalled();
    });
  });

  describe('deferring to something with a better claim on the keystroke', () => {
    it.each([
      ['an input', () => document.createElement('input')],
      ['a textarea', () => document.createElement('textarea')],
      [
        'a contenteditable surface',
        () => {
          const el = document.createElement('div');
          el.contentEditable = 'true';
          // jsdom does not derive `isContentEditable` from the attribute.
          Object.defineProperty(el, 'isContentEditable', { value: true });
          return el;
        },
      ],
    ])('stays silent while the user is typing into %s', (_label, make) => {
      // TEXTAREA also covers xterm.js's hidden helper textarea, which is what
      // has focus whenever a terminal does.
      const target = make();
      document.body.appendChild(target);
      const { handlers } = setup();

      press('/', { target });
      expect(handlers.onOpenSearch).not.toHaveBeenCalled();
    });

    it.each([
      ['Cmd', { metaKey: true }],
      ['Ctrl', { ctrlKey: true }],
      ['Alt', { altKey: true }],
    ])('defers a %s-modified chord to its owner', (_label, mods) => {
      // Cmd+T is bound globally to a new shell; without this guard it spawned
      // one here *and* there. Cmd+C belongs to the OS, and once opened the
      // colour picker instead of copying.
      useUiStore.setState({ selection: { kind: 'project', id: 10 } });
      const { handlers } = setup();

      press('t', mods);
      press('c', mods);

      expect(handlers.onSpawnProjectShell).not.toHaveBeenCalled();
      expect(handlers.onOpenColorPicker).not.toHaveBeenCalled();
    });
  });

  describe('deferring to a target that already owns Enter/click', () => {
    beforeEach(() => {
      useUiStore.setState({ selection: { kind: 'session', id: 7 } });
    });

    it.each([
      ['a button', () => document.createElement('button')],
      [
        'a tab-strip tab',
        () => {
          const el = document.createElement('div');
          el.setAttribute('role', 'tab');
          return el;
        },
      ],
      [
        'a role=button element',
        () => {
          const el = document.createElement('div');
          el.setAttribute('role', 'button');
          return el;
        },
      ],
    ])('ignores Enter dispatched from %s', (_label, make) => {
      const target = make();
      document.body.appendChild(target);
      const { handlers } = setup();

      press('Enter', { target });
      expect(handlers.onResumeSession).not.toHaveBeenCalled();
    });

    it('ignores Enter on a button inside an open confirm dialog', () => {
      // Regression: Enter on the dialog's own "Close" button used to also
      // resume the session it was closing, since this listener saw the
      // bubbled keydown with no way to tell the dialog already handled it.
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      const closeButton = document.createElement('button');
      dialog.appendChild(closeButton);
      document.body.appendChild(dialog);
      const { handlers } = setup();

      press('Enter', { target: closeButton });
      expect(handlers.onResumeSession).not.toHaveBeenCalled();
    });

    it('ignores "t" dispatched from a <select>', () => {
      useUiStore.setState({ selection: { kind: 'session', id: 7 } });
      const select = document.createElement('select');
      document.body.appendChild(select);
      const { handlers } = setup();

      press('t', { target: select });
      expect(handlers.onSpawnSessionShell).not.toHaveBeenCalled();
    });
  });

  it('stops listening once the caller unmounts', () => {
    const { handlers, view } = setup();

    view.unmount();
    press('/');

    expect(handlers.onOpenSearch).not.toHaveBeenCalled();
  });
});
