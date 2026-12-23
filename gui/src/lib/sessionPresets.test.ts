import { describe, it, expect, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import type { SessionPreset } from '../types';
import {
  describePreset,
  forgetPreset,
  loadPresets,
  presetPathLabel,
  presetTools,
  recordPreset,
} from './sessionPresets';

const preset = (over: Partial<SessionPreset> = {}): SessionPreset => ({
  id: 1,
  scope: 'new',
  path: '/code/shibaterm',
  tools: 'claude-code',
  branch: null,
  remote_host: null,
  prompt: null,
  used_at: '2026-08-31T00:00:00Z',
  ...over,
});

describe('presetTools', () => {
  it('splits the comma-joined list', () => {
    expect(presetTools({ tools: 'claude-code,codex' })).toEqual(['claude-code', 'codex']);
  });

  // An empty string splits to `['']`, which would put a nameless tool chip in
  // the modal and disable Start with no visible cause.
  it('is empty rather than a list of one empty string', () => {
    expect(presetTools({ tools: '' })).toEqual([]);
  });
});

describe('presetPathLabel', () => {
  it('takes the last segment, either separator, trailing slash or not', () => {
    expect(presetPathLabel('/code/shibaterm')).toBe('shibaterm');
    expect(presetPathLabel('/code/shibaterm/')).toBe('shibaterm');
    expect(presetPathLabel('C:\\code\\shibaterm')).toBe('shibaterm');
  });

  it('falls back to the whole path when there is no segment', () => {
    expect(presetPathLabel('/')).toBe('/');
  });
});

describe('describePreset', () => {
  it('names the directory and the tools', () => {
    expect(describePreset(preset())).toBe('shibaterm · claude-code');
  });

  it('adds only the fields that are set', () => {
    expect(describePreset(preset({ branch: 'fix/auth', remote_host: 'build-box' }))).toBe(
      'shibaterm · claude-code · ⑂ fix/auth · ⇄ build-box',
    );
  });

  // A pasted spec must not become a dropdown row several lines tall.
  it('collapses and truncates a long prompt', () => {
    const label = describePreset(preset({ prompt: `a\n${'b'.repeat(200)}` }));
    expect(label).not.toContain('\n');
    expect(label).toContain('…');
    expect(label.length).toBeLessThan(120);
  });
});

describe('backend calls', () => {
  beforeEach(() => invokeMock.mockReset());

  /**
   * Fail one command, answer the rest.
   *
   * `log_diagnostic` has to succeed: every swallowed rejection below routes
   * through `logRejection`, which logs via that same `invoke`. A blanket
   * rejection would fail the logging too, which is not the case under test.
   */
  const failing = (command: string, message: string) =>
    invokeMock.mockImplementation((cmd: string) =>
      cmd === command ? Promise.reject(new Error(message)) : Promise.resolve(),
    );

  it('returns an empty list rather than rejecting', async () => {
    failing('list_session_presets', 'no such table');
    await expect(loadPresets('new')).resolves.toEqual([]);
  });

  // A build without the command resolves `undefined`; the picker maps over it.
  it('returns an empty list for a non-array answer', async () => {
    invokeMock.mockResolvedValue(undefined);
    await expect(loadPresets('fanout')).resolves.toEqual([]);
  });

  it('passes the scope through', async () => {
    invokeMock.mockResolvedValue([preset()]);
    await loadPresets('fanout');
    expect(invokeMock).toHaveBeenCalledWith('list_session_presets', { scope: 'fanout' });
  });

  // The session has already started by the time this runs: a failed *memory*
  // of it must never surface as a failed launch.
  it('swallows a failed record', () => {
    failing('record_session_preset', 'disk full');
    expect(() => recordPreset({ scope: 'new', path: '/a', tools: 'claude-code' })).not.toThrow();
  });

  it('reports a failed forget as "did not delete"', async () => {
    failing('delete_session_preset', 'locked');
    await expect(forgetPreset(3)).resolves.toBe(false);
  });
});
