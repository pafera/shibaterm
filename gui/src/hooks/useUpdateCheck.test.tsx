import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const invokeMock = vi.fn();
const getVersionMock = vi.fn();
const isMainWindowMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: () => getVersionMock() }));
vi.mock('../lib/appWindow', () => ({ isMainWindow: () => isMainWindowMock() }));

// A configured channel, standing in for the shipped placeholder. Without this
// the hook short-circuits before the fetch and every test below asserts on a
// code path the build does not currently take.
vi.mock('../lib/updateCheck', async () => {
  const actual = await vi.importActual<typeof import('../lib/updateCheck')>('../lib/updateCheck');
  return { ...actual, UPDATE_MANIFEST_URL: 'https://releases.example.test/latest.json' };
});

import { useUpdateCheck } from './useUpdateCheck';
import { useDomainStore } from '../stores/domain';
import { DEFAULT_APPEARANCE } from '../types';

const fetchMock = vi.fn();

function answerWith(body: unknown, ok = true) {
  fetchMock.mockResolvedValue({ ok, json: () => Promise.resolve(body) });
}

beforeEach(() => {
  invokeMock.mockReset().mockResolvedValue(undefined);
  getVersionMock.mockReset().mockResolvedValue('0.2.7');
  isMainWindowMock.mockReset().mockReturnValue(true);
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  window.localStorage.clear();
  useDomainStore.setState({
    appearance: { ...DEFAULT_APPEARANCE },
    updates: { check_enabled: true },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useUpdateCheck', () => {
  it('reports a newer version', async () => {
    answerWith({ version: '0.3.0', notes_url: 'https://example.org/notes' });
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() =>
      expect(result.current.notice).toEqual({
        version: '0.3.0',
        notes_url: 'https://example.org/notes',
      }),
    );
  });

  it('says nothing when the running version is current', async () => {
    answerWith({ version: '0.2.7' });
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.notice).toBeNull();
  });

  it('makes no request at all when checking is off', async () => {
    // A setting labelled "don't check" that still checks and discards the
    // answer would be the worst possible version of this.
    useDomainStore.setState({ updates: { check_enabled: false } });
    renderHook(() => useUpdateCheck());
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('makes no request from a satellite window', async () => {
    isMainWindowMock.mockReturnValue(false);
    renderHook(() => useUpdateCheck());
    await Promise.resolve();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not ask again inside the interval', async () => {
    answerWith({ version: '0.3.0' });
    const { unmount } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    unmount();

    renderHook(() => useUpdateCheck());
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stamps the clock even when the host is down, so it does not retry in a loop', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() =>
      expect(window.localStorage.getItem('shibaterm.updateCheck.lastMs')).not.toBeNull(),
    );
    // A failure is silence: the user did not ask the question.
    expect(result.current.notice).toBeNull();
  });

  it('is silent on a non-ok response', async () => {
    answerWith({ version: '0.3.0' }, false);
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.notice).toBeNull();
  });

  it('is silent on a malformed manifest', async () => {
    answerWith({ version: 'latest' });
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.notice).toBeNull();
  });

  it('persists a dismissal through save_appearance and hides the line', async () => {
    answerWith({ version: '0.3.0' });
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(result.current.notice).not.toBeNull());

    act(() => result.current.dismiss());

    expect(result.current.notice).toBeNull();
    const saved = invokeMock.mock.calls.find(([cmd]) => cmd === 'save_appearance');
    expect(saved?.[1].appearance.dismissed_hints).toContain('update_available_0.3.0');
  });

  it('stays quiet for a version already dismissed', async () => {
    useDomainStore.setState({
      appearance: { ...DEFAULT_APPEARANCE, dismissed_hints: ['update_available_0.3.0'] },
    });
    answerWith({ version: '0.3.0' });
    const { result } = renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(result.current.notice).toBeNull();
  });

  it('sends nothing identifying with the request', async () => {
    answerWith({ version: '0.3.0' });
    renderHook(() => useUpdateCheck());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    // Bounded, or a host that accepts connections and never answers leaves a
    // pending fetch for the life of the window.
    expect(init.signal).toBeDefined();
  });
});
