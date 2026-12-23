import { describe, it, expect, vi } from 'vitest';
import { canSendNow, sendPromptNow } from './sendNow';
import type { Session } from '../types';

// `terminalIo` reaches for the Tauri IPC; only the injected `deliver` is
// exercised here, but the module is imported at load.
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }));

const session = (over: Partial<Session>): Session =>
  ({ status: 'waiting', pending_approval: null, ...over }) as Session;

describe('canSendNow', () => {
  it('is true only for a waiting session with no approval dialog open', () => {
    expect(canSendNow(session({ status: 'waiting', pending_approval: null }))).toBe(true);
    // A prompt typed into a running agent is noise — the queue's own exclusion.
    expect(canSendNow(session({ status: 'active' }))).toBe(false);
    // Its first keystrokes would answer the dialog.
    expect(canSendNow(session({ status: 'waiting', pending_approval: 'Bash rm -rf /' }))).toBe(
      false,
    );
    expect(canSendNow(undefined)).toBe(false);
  });
});

describe('sendPromptNow', () => {
  it('submits a single-line prompt with a trailing carriage return', async () => {
    const deliver = vi.fn(async () => true);
    await sendPromptNow(7, 'run the tests', deliver);
    expect(deliver).toHaveBeenCalledWith(7, 'run the tests\r');
  });

  it('sends a multi-line prompt as one paste plus a single Enter', async () => {
    // The same bracketed-paste path a queued prompt's normal delivery uses, so
    // the newlines do not submit the prompt early. No DECSET 2004 registered
    // for tab 7 in this test, so the body goes bare.
    const deliver = vi.fn(async () => true);
    await sendPromptNow(7, 'first\nsecond', deliver);
    expect(deliver).toHaveBeenCalledWith(7, 'first\nsecond\r');
  });

  it('trims, and refuses an empty prompt without writing anything', async () => {
    const deliver = vi.fn(async () => true);
    expect(await sendPromptNow(7, '   \n ', deliver)).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
  });
});
