import { describe, it, expect } from 'vitest';
import { activityLine } from './sessionActivity';
import type { SessionActivity } from '../types';

const act = (kind: SessionActivity['kind'], detail: string | null): SessionActivity => ({
  kind,
  detail,
});

describe('activityLine', () => {
  it('names the tool a busy session is running', () => {
    expect(activityLine('active', act('running_tool', 'Bash: cargo test'), undefined)?.text).toBe(
      '⚙ Bash: cargo test',
    );
  });

  // The scraped spinner carries elapsed time and token counts, which the JSONL
  // does not. For a session that is merely thinking it is the better line.
  it('prefers the scraped spinner while the tool is only thinking', () => {
    const line = activityLine('active', act('thinking', null), '· Determining… (16s · 582 tokens)');
    expect(line?.text).toBe('· Determining… (16s · 582 tokens)');
  });

  // …but not when the JSONL has something specific. A named command beats a
  // generic spinner.
  it('prefers a named tool call over the spinner', () => {
    expect(
      activityLine('active', act('running_tool', 'Edit: src/lib.rs'), '· Determining… (16s)')?.text,
    ).toBe('⚙ Edit: src/lib.rs');
  });

  it('renders nothing for a session with no signal at all', () => {
    expect(activityLine('active', undefined, undefined)).toBeNull();
  });

  // The line is a statement that the tool is working. Every status other than
  // `active` says it is not, whatever either map still holds.
  it('renders nothing for any session that is not mid-turn', () => {
    expect(
      activityLine('waiting', act('awaiting_input', 'Delete the old migration?'), 'spinner'),
    ).toBeNull();
    expect(activityLine('waiting', act('running_tool', 'Bash: cargo test'), 'spinner')).toBeNull();
    expect(activityLine('ended', act('running_tool', 'Bash: cargo test'), 'spinner')).toBeNull();
    expect(activityLine('crashed', act('awaiting_input', 'anything?'), 'spinner')).toBeNull();
  });

  it('shows a shell a finished turn left running, on a waiting session only', () => {
    expect(activityLine('waiting', undefined, '1 shell still running')?.text).toBe(
      '1 shell still running',
    );
    expect(activityLine('ended', undefined, '1 shell still running')).toBeNull();
  });

  // The turn is over — the question it ended on belongs to the tab, not to a
  // row that only reports work in progress.
  it('never quotes an awaiting-input detail, even on an active session', () => {
    expect(
      activityLine('active', act('awaiting_input', 'Delete the old migration?'), undefined),
    ).toBeNull();
  });

  // The one case where an active `awaiting_input` still renders: the backend
  // has seen the new turn start and the terminal is repainting, while the JSONL
  // still ends on the previous turn's final message.
  it('falls through to the spinner when the JSONL lags the start of a turn', () => {
    expect(
      activityLine('active', act('awaiting_input', 'Delete the old migration?'), '· Determining…')
        ?.text,
    ).toBe('· Determining…');
  });
});
