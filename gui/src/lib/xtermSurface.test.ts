import { describe, it, expect } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import type { WebglAddon } from '@xterm/addon-webgl';

/**
 * The `@xterm/*` surface the suite hand-mocks, asserted at compile time.
 *
 * Four test files stub `Terminal` and its addons — jsdom has no canvas or WebGL,
 * so there is no alternative — and each stub is a hand-written class pinned to
 * nothing. A major `@xterm` bump that renames `onData`, changes what `write`
 * accepts, or moves `buffer.active` would leave all four mocks satisfying their
 * own tests perfectly while the shipped app broke, because a `vi.mock` factory
 * is checked against the real module by exactly nothing.
 *
 * `Pick` is what closes that: it names a member of the real type, so a rename or
 * a removal upstream is a `tsc --noEmit` failure in this file rather than a
 * green suite over a broken app. The `satisfies` assertions below go one step
 * further for the members whose *signature* the mocks reproduce — a `write` that
 * stopped accepting `Uint8Array` would not be caught by the name alone.
 *
 * This file asserts types and nothing else. The single runtime test exists so
 * the file is a test file rather than a module nothing imports, which is what
 * keeps `knip` from reporting it and keeps the assertions inside the suite the
 * CI job runs.
 */

/** Members of `Terminal` that `TerminalTab.test.tsx`'s mock implements. */
type MockedTerminal = Pick<
  Terminal,
  | 'options'
  | 'rows'
  | 'cols'
  | 'buffer'
  | 'loadAddon'
  | 'open'
  | 'write'
  | 'focus'
  | 'dispose'
  | 'getSelection'
  | 'attachCustomKeyEventHandler'
  | 'onTitleChange'
  | 'onSelectionChange'
  | 'onData'
>;

/** Members of the addons the same suites stub. */
type MockedFitAddon = Pick<FitAddon, 'fit' | 'proposeDimensions' | 'dispose'>;
type MockedSearchAddon = Pick<SearchAddon, 'findNext' | 'findPrevious' | 'onDidChangeResults'>;
type MockedWebglAddon = Pick<WebglAddon, 'onContextLoss' | 'dispose'>;

/**
 * `write` must keep accepting both a string and the zero-copy `Uint8Array` view
 * the PTY path hands it — see `lib/ptyFrame.ts`. A `write` narrowed to `string`
 * upstream would make every byte of terminal output take the decode path this
 * assertion exists to prevent.
 */
const _writeAcceptsBytes: (data: string | Uint8Array) => void =
  null as unknown as MockedTerminal['write'];

/** The handler shape `TerminalTab`'s tests drive keystrokes through. */
const _onDataTakesAStringHandler: (handler: (data: string) => void) => { dispose: () => void } =
  null as unknown as MockedTerminal['onData'];

/**
 * The three `buffer.active` members the reattach and viewport tests read. Spelled
 * out rather than picked wholesale because the mock supplies only these.
 */
type MockedBufferActive = Pick<MockedTerminal['buffer']['active'], 'baseY' | 'length' | 'getLine'>;
const _baseYIsANumber: number = null as unknown as MockedBufferActive['baseY'];
const _lengthIsANumber: number = null as unknown as MockedBufferActive['length'];

/** `proposeDimensions` returning `undefined` is the real addon's unmeasurable answer. */
const _proposeMayReturnUndefined: () => { cols: number; rows: number } | undefined =
  null as unknown as MockedFitAddon['proposeDimensions'];

describe('the @xterm surface the mocks reproduce', () => {
  it('is asserted by the compiler, not by this assertion', () => {
    // Every claim in this file is a type. If `tsc --noEmit` passes, the mocked
    // surface still exists on the real types; if it does not, this file is where
    // the upgrade reports it. The runtime body only anchors the types in a test
    // file — see the module comment.
    expect([
      _writeAcceptsBytes,
      _onDataTakesAStringHandler,
      _baseYIsANumber,
      _lengthIsANumber,
      _proposeMayReturnUndefined,
    ]).toHaveLength(5);
  });
});

// Referenced so `noUnusedLocals` sees them; the assertion is the declaration.
export type {
  MockedTerminal,
  MockedFitAddon,
  MockedSearchAddon,
  MockedWebglAddon,
  MockedBufferActive,
};
