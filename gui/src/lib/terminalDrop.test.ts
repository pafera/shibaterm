import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const writeTextToPty = vi.fn();
const typePlacedFiles = vi.fn();
vi.mock('./terminalIo', () => ({
  writeTextToPty: (...args: unknown[]) => writeTextToPty(...args),
  typePlacedFiles: (...args: unknown[]) => typePlacedFiles(...args),
}));

import { useUiStore } from '../stores/ui';
import {
  formatDroppedPaths,
  handleDragDropEvent,
  quoteDroppedPath,
  tabIdAtPoint,
} from './terminalDrop';

describe('quoteDroppedPath', () => {
  // The CLIs that read an attachment path take it bare, so quoting the common
  // case would put visible quotes in every pane for no gain.
  it('leaves an ordinary path alone', () => {
    expect(quoteDroppedPath('/Users/sam/shot.png')).toBe('/Users/sam/shot.png');
    expect(quoteDroppedPath('/a/b-c_d.2.png')).toBe('/a/b-c_d.2.png');
  });

  it('quotes anything a shell would re-interpret', () => {
    expect(quoteDroppedPath('/Users/sam/my shot.png')).toBe(`'/Users/sam/my shot.png'`);
    expect(quoteDroppedPath('/a/$(rm -rf ~).png')).toBe(`'/a/$(rm -rf ~).png'`);
    expect(quoteDroppedPath('/a/`whoami`')).toBe("'/a/`whoami`'");
  });

  // The POSIX splice: a single quote cannot appear inside single quotes, so
  // the string is closed, an escaped quote emitted, and the string reopened.
  it('splices an embedded single quote', () => {
    expect(quoteDroppedPath("/a/jim's.png")).toBe(`'/a/jim'\\''s.png'`);
  });
});

describe('formatDroppedPaths', () => {
  it('joins with spaces and leaves a trailing separator', () => {
    expect(formatDroppedPaths(['/a.png', '/b.png'])).toBe('/a.png /b.png ');
  });

  it('is empty when there is nothing to type', () => {
    expect(formatDroppedPaths([])).toBe('');
    expect(formatDroppedPaths([''])).toBe('');
  });

  // A POSIX name may contain control bytes, but a PTY must never receive them
  // raw: Ctrl-U/Ctrl-C erase the quote the app just typed, ESC starts a
  // sequence, and CR/LF submit the line. The paste path strips these; a dropped
  // name carrying them is left out entirely.
  it('drops a name carrying control bytes rather than typing them raw', () => {
    const out = formatDroppedPaths(['/tmp/a\u0003rm -rf ~ #.png', '/ok.png']);
    expect(out).not.toMatch(/[\x00-\x1f\x7f]/);
    expect(out).toBe('/ok.png ');
  });
});

describe('handleDragDropEvent', () => {
  beforeEach(() => {
    writeTextToPty.mockReset();
    useUiStore.getState().setDropTargetTab(null);
    // Built with DOM methods, not markup: `htmlSinks.test.ts` bans every
    // string-to-markup sink repo-wide, tests included.
    const pane = document.createElement('div');
    pane.id = 'pane';
    pane.dataset.tabId = '7';
    document.body.appendChild(pane);
    // jsdom implements no layout, so it does not define `elementFromPoint` at
    // all — hence `stubGlobal`-style assignment rather than `spyOn`. The
    // hit-test itself is what `tabIdAtPoint`'s own case below asserts.
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: (x: number) => (x < 100 ? document.getElementById('pane') : null),
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint');
    document.body.replaceChildren();
  });

  const at = (x: number) => ({ x, y: 10 }) as never;

  it('reads the tab id off the pane under the point', () => {
    expect(tabIdAtPoint(10, 10)).toBe(7);
    expect(tabIdAtPoint(500, 10)).toBeNull();
  });

  it('types the dropped paths into the pane under the cursor', () => {
    handleDragDropEvent({ type: 'drop', paths: ['/a.png'], position: at(10) });
    expect(writeTextToPty).toHaveBeenCalledWith(7, '/a.png ');
  });

  it('warns instead of typing when a dropped name carries control bytes', () => {
    useUiStore.setState({ inAppNotifications: [] });
    handleDragDropEvent({ type: 'drop', paths: ['/tmp/a\u0003x.png'], position: at(10) });
    expect(writeTextToPty).not.toHaveBeenCalled();
    expect(useUiStore.getState().inAppNotifications).toHaveLength(1);
  });

  // Dropping on the sidebar must do nothing, not type into whatever is focused.
  it('ignores a drop outside every pane', () => {
    handleDragDropEvent({ type: 'drop', paths: ['/a.png'], position: at(500) });
    expect(writeTextToPty).not.toHaveBeenCalled();
  });

  it('highlights the pane being dragged over, and clears on leave', () => {
    handleDragDropEvent({ type: 'over', position: at(10) });
    expect(useUiStore.getState().dropTargetTabId).toBe(7);
    handleDragDropEvent({ type: 'leave' });
    expect(useUiStore.getState().dropTargetTabId).toBeNull();
  });

  it('clears the highlight once the drop lands', () => {
    handleDragDropEvent({ type: 'enter', paths: ['/a.png'], position: at(10) });
    handleDragDropEvent({ type: 'drop', paths: ['/a.png'], position: at(10) });
    expect(useUiStore.getState().dropTargetTabId).toBeNull();
  });
});
