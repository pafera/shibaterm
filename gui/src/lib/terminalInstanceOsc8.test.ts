// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ILink, Terminal } from '@xterm/xterm';
import { createTerminalInstance } from './terminalInstance';

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

type Provider = { provideLinks(y: number, cb: (links?: ILink[]) => void): void };

/** Write `text` linked to `uri`, click every row of it, return what was questioned. */
async function asked(uri: string, text: string, cols: number): Promise<string[]> {
  const el = document.createElement('div');
  document.body.append(el);
  const questioned: string[] = [];
  const term: Terminal = createTerminalInstance(el, {
    appearance: { font_family: 'm', font_size: 12, scrollback_lines: 100 } as never,
    theme: {},
    onSearchResults: () => {},
    confirmMismatchedLink: (shown) => {
      questioned.push(shown);
      return Promise.resolve(false);
    },
  }).terminal;
  term.resize(cols, 10);
  await new Promise<void>((r) => term.write(`\x1b]8;;${uri}\x07${text}\x1b]8;;\x07 tail`, r));
  const core = (term as unknown as { _core: { _linkProviderService: { linkProviders: Provider[] } } })
    ._core;
  for (let y = 1; y <= 10; y++) {
    core._linkProviderService.linkProviders[0]?.provideLinks(y, (links) => {
      for (const link of links ?? []) link.activate(new MouseEvent('click'), uri);
    });
  }
  return questioned;
}

describe('OSC 8 mismatch warning', () => {
  beforeAll(() => {
    window.matchMedia ??= (() => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    })) as never;
  });
  const url = 'https://example.com/a/rather/long/path';

  it('does not ask about an honest link', async () => {
    expect(await asked(url, url, 80)).toEqual([]);
  });

  it('does not ask about an honest link wrapped over several rows', async () => {
    expect(await asked(url, url, 15)).toEqual([]);
  });

  it('still asks when the text names another target', async () => {
    expect(await asked('https://evil.example/', url, 80)).toEqual([url]);
    expect((await asked('https://evil.example/', url, 15)).length).toBeGreaterThan(0);
  });
});
