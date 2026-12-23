import { beforeEach, describe, expect, it, vi } from 'vitest';

import { terminalBracketedPasteRegistry } from './terminalModes';

const writeTextToPty = vi.fn();
vi.mock('./terminalIo', () => ({
  writeTextToPty: (...args: unknown[]) => writeTextToPty(...args),
}));

const { _resetForTest, cancelPrompt, deliverPromptOnFirstOutput, queuePrompt } =
  await import('./pendingPrompt');

beforeEach(() => {
  _resetForTest();
  writeTextToPty.mockClear();
  terminalBracketedPasteRegistry.clear();
});

describe('pendingPrompt', () => {
  it('delivers on the first output and not before', () => {
    queuePrompt(7, 'refactor the parser');
    expect(writeTextToPty).not.toHaveBeenCalled();

    expect(deliverPromptOnFirstOutput(7)).toBe(true);
    expect(writeTextToPty).toHaveBeenCalledWith(7, 'refactor the parser');
  });

  it('delivers once, however much output follows', () => {
    // Every chunk of a busy session passes through the same handler; a prompt
    // re-sent per chunk would type the task into the pane hundreds of times.
    queuePrompt(7, 'go');
    deliverPromptOnFirstOutput(7);
    expect(deliverPromptOnFirstOutput(7)).toBe(false);
    expect(writeTextToPty).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a tab with no queued prompt', () => {
    expect(deliverPromptOnFirstOutput(99)).toBe(false);
    expect(writeTextToPty).not.toHaveBeenCalled();
  });

  it('ignores an empty prompt rather than queueing one', () => {
    queuePrompt(7, '');
    expect(deliverPromptOnFirstOutput(7)).toBe(false);
  });

  it('sends no trailing newline', () => {
    // "Type this" and "type this and run it" are different intentions, and the
    // fan-out modal promises the first.
    queuePrompt(7, 'do the thing');
    deliverPromptOnFirstOutput(7);
    expect(writeTextToPty).toHaveBeenCalledWith(7, 'do the thing');
  });

  it('wraps a multi-line fan-out prompt so its newlines stay literal, without submitting', () => {
    // The modal promises "type this", not "type this and run it", so a
    // multi-line prompt must not submit — but its newlines must not act as
    // Enter either. One bracketed paste keeps them literal, no trailing Enter.
    terminalBracketedPasteRegistry.set(7, () => true);
    queuePrompt(7, 'step one\nstep two');
    deliverPromptOnFirstOutput(7);
    expect(writeTextToPty).toHaveBeenCalledWith(7, '\x1b[200~step one\nstep two\x1b[201~');
  });

  it('forgets a cancelled prompt', () => {
    // A spawn that failed, or a tab closed before its process spoke. Delivering
    // later would type the task into whatever next holds that tab id.
    queuePrompt(7, 'go');
    cancelPrompt(7);
    expect(deliverPromptOnFirstOutput(7)).toBe(false);
  });

  it('keeps prompts for different tabs apart', () => {
    queuePrompt(1, 'first');
    queuePrompt(2, 'second');
    deliverPromptOnFirstOutput(2);
    expect(writeTextToPty).toHaveBeenCalledWith(2, 'second');
    expect(writeTextToPty).toHaveBeenCalledTimes(1);
    deliverPromptOnFirstOutput(1);
    expect(writeTextToPty).toHaveBeenCalledWith(1, 'first');
  });
});
