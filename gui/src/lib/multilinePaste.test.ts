import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MultilinePastePolicy } from '../types';
import { useDomainStore } from '../stores/domain';

// Bracketed paste is per-tab state owned by the xterm instance, which no unit
// test has; the decision function only needs to know what it would answer.
const bracketed = vi.fn<(tabId: number) => boolean>(() => false);
vi.mock('./terminalModes', () => ({ wantsBracketedPaste: (id: number) => bracketed(id) }));

import { registerMultilinePasteAsk, resolveMultilinePaste } from './multilinePaste';

function setPolicy(policy: MultilinePastePolicy) {
  useDomainStore.setState({
    terminalPermissions: {
      osc52_clipboard: 'ask',
      osc8_links_enabled: true,
      allow_file_links: false,
      confirm_multiline_paste: policy,
    },
  });
}

describe('resolveMultilinePaste', () => {
  beforeEach(() => {
    bracketed.mockReset();
    bracketed.mockReturnValue(false);
    setPolicy('unbracketed');
  });

  it('leaves a single line alone however strict the policy is', async () => {
    setPolicy('always');
    const ask = vi.fn();
    registerMultilinePasteAsk(1, ask);

    // `normalizePaste` already dropped the trailing newline, so the ordinary
    // "copy a command, paste it" case is this one.
    expect(await resolveMultilinePaste([1], 'git status')).toBe('git status');
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask under the never policy', async () => {
    setPolicy('never');
    const ask = vi.fn();
    registerMultilinePasteAsk(1, ask);

    expect(await resolveMultilinePaste([1], 'one\ntwo')).toBe('one\ntwo');
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask when the pane has bracketed paste on', async () => {
    bracketed.mockReturnValue(true);
    const ask = vi.fn();
    registerMultilinePasteAsk(1, ask);

    expect(await resolveMultilinePaste([1], 'one\ntwo')).toBe('one\ntwo');
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks in an unbracketed pane and joins on the one-line answer', async () => {
    const ask = vi.fn().mockResolvedValue('one-line');
    registerMultilinePasteAsk(1, ask);

    expect(await resolveMultilinePaste([1], 'one\ntwo\nthree')).toBe('one two three');
    expect(ask).toHaveBeenCalledWith('one\ntwo\nthree');
  });

  it('returns null when the paste is cancelled, so nothing is written', async () => {
    registerMultilinePasteAsk(1, vi.fn().mockResolvedValue('cancel'));

    expect(await resolveMultilinePaste([1], 'one\ntwo')).toBeNull();
  });

  it('pastes unchanged when the pane has no confirm handler', async () => {
    // A missing modal host must never swallow a paste.
    expect(await resolveMultilinePaste([42], 'one\ntwo')).toBe('one\ntwo');
  });
});
