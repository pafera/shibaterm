import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  readText: vi.fn(async () => ''),
  readImage: vi.fn(async () => ({
    rgba: async () => new Uint8Array(4),
    size: async () => ({ width: 1, height: 1 }),
    close: async () => {},
  })),
  writeText: vi.fn(async () => {}),
}));
const notifyError = vi.fn();
vi.mock('./notifications', async (original) => ({
  ...(await original<typeof import('./notifications')>()),
  notifyError: (...args: unknown[]) => notifyError(...args),
}));

import { handleDragDropEvent } from './terminalDrop';
import { pasteIntoPty } from './terminalIo';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import type { Session } from '../types';

const REMOTE = '/tmp/shibaterm-up.abcdefgh/my shot.png';

/** Every `write_pty` as [tab, text]. */
const writes = () =>
  invokeMock.mock.calls
    .filter(([cmd]) => cmd === 'write_pty')
    .map(([, bytes, opts]) => [
      Number(opts.headers['x-session-id']),
      new TextDecoder().decode(bytes as Uint8Array),
    ]);

const drop = () => {
  const pane = document.createElement('div');
  pane.dataset.tabId = '2';
  document.elementFromPoint = () => pane;
  handleDragDropEvent({
    type: 'drop',
    paths: ['/Users/sam/my shot.png'],
    position: { x: 1, y: 1 },
  } as never);
};

let place: () => Promise<string>;

beforeEach(() => {
  place = async () => REMOTE;
  notifyError.mockReset();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'save_clipboard_image') return '/var/t/clip.png';
    if (cmd === 'place_session_file') return place();
    return undefined;
  });
  useDomainStore.setState({
    sessions: [
      { id: 1, remote_host: null } as Session,
      { id: 2, remote_host: 'box' } as Session,
    ],
    activeTabs: [1, 2],
  });
  useUiStore.setState({ inAppNotifications: [] });
});

afterEach(() => vi.restoreAllMocks());

describe('files for a remote session', () => {
  it('copies a dropped file, shows progress and types the quoted remote path', async () => {
    let finish = (_: string) => {};
    place = () => new Promise((resolve) => (finish = resolve));
    drop();
    expect(useUiStore.getState().inAppNotifications[0]?.title).toBe('Copying to box…');
    finish(REMOTE);
    await vi.waitFor(() => expect(writes()).toEqual([[2, `'${REMOTE}' `]]));
    expect(invokeMock).toHaveBeenCalledWith('place_session_file', {
      sessionId: 2,
      path: '/Users/sam/my shot.png',
    });
    await vi.waitFor(() => expect(useUiStore.getState().inAppNotifications).toEqual([]));
  });

  it('gives each broadcast tab a path valid on its own machine', async () => {
    await pasteIntoPty([1, 2]);
    await vi.waitFor(() =>
      expect(writes()).toEqual([
        [1, '/var/t/clip.png'],
        [2, `'${REMOTE}'`],
      ]),
    );
  });

  it('types nothing and reports a failed copy', async () => {
    place = async () => {
      throw new Error('no key login');
    };
    await pasteIntoPty([2]);
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalled());
    drop();
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalledTimes(2));
    expect(writes()).toEqual([]);
  });

  it('types nothing when the tab closed meanwhile', async () => {
    place = async () => {
      useDomainStore.setState({ activeTabs: [1] });
      return REMOTE;
    };
    drop();
    await vi.waitFor(() => expect(invokeMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(writes()).toEqual([]);
  });
});
