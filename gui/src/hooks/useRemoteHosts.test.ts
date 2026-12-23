import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  hosts: [] as unknown,
  profiles: [] as unknown,
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (cmd === 'list_remote_hosts') {
      if (h.hosts instanceof Error) throw h.hosts;
      return h.hosts;
    }
    if (cmd === 'list_remote_host_profiles') {
      if (h.profiles instanceof Error) throw h.profiles;
      return h.profiles;
    }
    return undefined;
  }),
}));
vi.mock('../lib/diagnosticLog', () => ({ logRejection: () => () => {} }));

import { useRemoteHosts } from './useRemoteHosts';

beforeEach(() => {
  h.hosts = [];
  h.profiles = [];
});

describe('useRemoteHosts', () => {
  it('starts empty and fills in once both fetches resolve', async () => {
    h.hosts = ['box.example.com', 'gpu.example.com'];
    h.profiles = [{ nickname: 'gpu box', host: 'gpu.example.com', default_cwd: null }];
    const { result } = renderHook(() => useRemoteHosts());
    expect(result.current).toEqual({ knownHosts: [], profiles: [] });
    await act(async () => {});
    expect(result.current).toEqual({
      knownHosts: ['box.example.com', 'gpu.example.com'],
      profiles: [{ nickname: 'gpu box', host: 'gpu.example.com', default_cwd: null }],
    });
  });

  it('stays empty when either backend call rejects', async () => {
    h.hosts = new Error('no such command');
    h.profiles = new Error('no such command');
    const { result } = renderHook(() => useRemoteHosts());
    await act(async () => {});
    expect(result.current).toEqual({ knownHosts: [], profiles: [] });
  });

  it('stays empty for a shape that is not an array', async () => {
    h.hosts = undefined;
    h.profiles = undefined;
    const { result } = renderHook(() => useRemoteHosts());
    await act(async () => {});
    expect(result.current).toEqual({ knownHosts: [], profiles: [] });
  });
});
