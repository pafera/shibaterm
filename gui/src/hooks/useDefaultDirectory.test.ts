import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({ homeDirFails: false }));

vi.mock('@tauri-apps/api/path', () => ({
  homeDir: async () => {
    if (h.homeDirFails) throw new Error('no home');
    return '/Users/alice';
  },
}));

import { useDefaultDirectory } from './useDefaultDirectory';

beforeEach(() => {
  h.homeDirFails = false;
});

describe('useDefaultDirectory', () => {
  it('uses initialPath when given, without touching homeDir', async () => {
    const setPath = vi.fn();
    renderHook(() => useDefaultDirectory('/repos/shibaterm', setPath));
    await act(async () => {});
    expect(setPath).toHaveBeenCalledWith('/repos/shibaterm');
    expect(setPath).toHaveBeenCalledTimes(1);
  });

  it('falls back to the home directory when no initialPath is given', async () => {
    const setPath = vi.fn();
    renderHook(() => useDefaultDirectory(undefined, setPath));
    await act(async () => {});
    expect(setPath).toHaveBeenCalledWith('/Users/alice');
  });

  it('falls back to empty string when homeDir rejects', async () => {
    h.homeDirFails = true;
    const setPath = vi.fn();
    renderHook(() => useDefaultDirectory(undefined, setPath));
    await act(async () => {});
    expect(setPath).toHaveBeenCalledWith('');
  });

  it('does not call setPath after unmount', async () => {
    const setPath = vi.fn();
    const { unmount } = renderHook(() => useDefaultDirectory(undefined, setPath));
    unmount();
    await act(async () => {});
    expect(setPath).not.toHaveBeenCalled();
  });
});
