import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ encoded: undefined as undefined | (() => Promise<Uint8Array>), refuse: false, text: '' }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'save_clipboard_image') {
      if (h.refuse) throw new Error('request body too large');
      return '/tmp/clip.png';
    }
    return undefined;
  }),
}));
vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  readImage: vi.fn(async () => ({
    rgba: async () => new Uint8Array(4),
    size: async () => ({ width: 1, height: 1 }),
    close: async () => {},
    encoded: h.encoded,
  })),
  readText: vi.fn(async () => h.text),
  writeText: vi.fn(async () => {}),
}));

import { invoke } from '@tauri-apps/api/core';
import { useUiStore } from '../stores/ui';
import { pasteIntoPty } from './terminalIo';

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  h.encoded = undefined;
  h.refuse = false;
  h.text = '';
});

it('a refused clipboard image is reported, not called an empty clipboard', async () => {
  h.refuse = true;
  const push = vi.spyOn(useUiStore.getState(), 'pushInAppNotification');
  await pasteIntoPty([1]);
  const titles = push.mock.calls.map(([n]) => n.title);
  expect(titles).toEqual(['Could not paste the image']);
});

it('sends the compressed image when the clipboard has one', async () => {
  h.encoded = async () => new Uint8Array([137, 80]);
  await pasteIntoPty([1]);
  const save = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === 'save_clipboard_image');
  expect([...(save?.[1] as Uint8Array)]).toEqual([137, 80]);
  expect(save?.[2]).toEqual({ headers: { 'x-image-format': 'encoded' } });
});

it('still pastes the text beside an image that was refused', async () => {
  h.refuse = true;
  h.text = 'https://example.com/a.png';
  await pasteIntoPty([1]);
  const write = vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === 'write_pty');
  expect(new TextDecoder().decode(write?.[1] as Uint8Array)).toBe(h.text);
});
