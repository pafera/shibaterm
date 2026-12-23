import { describe, it, expect, beforeEach } from 'vitest';
import { useUiStore } from './ui';

/**
 * The two bits of UI state a bulk action and a file drop hang off.
 *
 * Both are guarded writes, and the guard is the point: `over` fires
 * continuously during a drag, and `clearBulkSelection` runs on every close and
 * every escape. An unconditional assignment in either would touch the store
 * root and re-render every subscriber for nothing.
 */
describe('bulk selection', () => {
  beforeEach(() => useUiStore.setState({ bulkSelection: [] }));

  it('toggles a session in and back out', () => {
    const { toggleBulkSelection } = useUiStore.getState();
    toggleBulkSelection(1);
    toggleBulkSelection(2);
    expect(useUiStore.getState().bulkSelection).toEqual([1, 2]);
    toggleBulkSelection(1);
    expect(useUiStore.getState().bulkSelection).toEqual([2]);
  });

  it('replaces the whole selection', () => {
    useUiStore.getState().setBulkSelection([3, 4]);
    expect(useUiStore.getState().bulkSelection).toEqual([3, 4]);
  });

  // Copied, not aliased: the caller's array is usually a derived list that is
  // rebuilt on the next render.
  it('does not alias the caller’s array', () => {
    const ids = [5];
    useUiStore.getState().setBulkSelection(ids);
    ids.push(6);
    expect(useUiStore.getState().bulkSelection).toEqual([5]);
  });

  it('clears', () => {
    useUiStore.getState().setBulkSelection([1, 2]);
    useUiStore.getState().clearBulkSelection();
    expect(useUiStore.getState().bulkSelection).toEqual([]);
  });

  it('leaves an already-empty selection untouched', () => {
    const before = useUiStore.getState().bulkSelection;
    useUiStore.getState().clearBulkSelection();
    expect(useUiStore.getState().bulkSelection).toBe(before);
  });
});

describe('hide transcript-missing rows', () => {
  beforeEach(() => useUiStore.setState({ hideTranscriptMissing: false }));

  it('toggles on and back off', () => {
    const { toggleHideTranscriptMissing } = useUiStore.getState();
    toggleHideTranscriptMissing();
    expect(useUiStore.getState().hideTranscriptMissing).toBe(true);
    toggleHideTranscriptMissing();
    expect(useUiStore.getState().hideTranscriptMissing).toBe(false);
  });
});

describe('drop target', () => {
  beforeEach(() => useUiStore.setState({ dropTargetTabId: null }));

  it('records and clears the pane under the drag', () => {
    useUiStore.getState().setDropTargetTab(7);
    expect(useUiStore.getState().dropTargetTabId).toBe(7);
    useUiStore.getState().setDropTargetTab(null);
    expect(useUiStore.getState().dropTargetTabId).toBeNull();
  });

  // `over` fires on every mouse move; re-writing the same id would notify
  // every pane each time.
  it('is a no-op when the target has not changed', () => {
    useUiStore.getState().setDropTargetTab(7);
    const snapshot = useUiStore.getState();
    useUiStore.getState().setDropTargetTab(7);
    expect(useUiStore.getState()).toBe(snapshot);
  });
});
