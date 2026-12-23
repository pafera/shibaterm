import { afterEach, describe, expect, it } from 'vitest';
import { clearMocks } from '@tauri-apps/api/mocks';
import { invoke } from '@tauri-apps/api/core';
import { setupDevMocks } from './devMocks';

describe('setupDevMocks', () => {
  afterEach(() => clearMocks());

  it('answers every command the startup path calls before first paint', async () => {
    setupDevMocks();
    await expect(invoke('list_projects')).resolves.toEqual([
      expect.objectContaining({ name: 'shibaterm' }),
    ]);
    await expect(invoke('get_active_sessions')).resolves.toEqual([
      expect.objectContaining({ status: 'waiting' }),
    ]);
    await expect(invoke('get_config')).resolves.toEqual(
      expect.objectContaining({ appearance: expect.anything() }),
    );
  });

  it('rejects a command it does not fixture, instead of resolving undefined', async () => {
    // A real command always returns `Result<T>`; resolving `undefined` here
    // let a dev-only crash (destructuring a fixture-less result) through
    // silently instead of surfacing it the way production's reject would.
    setupDevMocks();
    await expect(invoke('set_app_frontmost', { frontmost: true })).rejects.toThrow();
  });
});
