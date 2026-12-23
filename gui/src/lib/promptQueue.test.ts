import { describe, it, expect } from 'vitest';
import {
  clearPromptQueue,
  dequeuePrompt,
  enqueuePrompt,
  MAX_PROMPT_CHARS,
  MAX_QUEUED_PROMPTS,
  queuedCount,
  queueUnavailableReason,
  removeQueuedPrompt,
  shouldDeliver,
  submittable,
  type PromptQueues,
} from './promptQueue';
import type { Session, ToolCapabilities } from '../types';

const capable = (overrides: Partial<ToolCapabilities> = {}): ToolCapabilities =>
  ({
    id: 'claude-code',
    display_name: 'Claude Code',
    available: true,
    can_resume: true,
    can_fork: true,
    has_auto_accept: true,
    authoritative_state: true,
    tracks_usage: true,
    auto_titles: true,
    discoverable: true,
    ...overrides,
  }) as ToolCapabilities;

const session = (overrides: Partial<Session> = {}): Session =>
  ({ id: 1, tool: 'claude-code', ...overrides }) as Session;

describe('enqueuePrompt', () => {
  it('trims, because a textarea picks up whitespace a TUI would submit', () => {
    const { queues } = enqueuePrompt({}, 1, '  run the tests  ');
    expect(queues[1]).toEqual(['run the tests']);
  });

  it('ignores an empty or whitespace-only prompt without complaining', () => {
    expect(enqueuePrompt({}, 1, '   ')).toEqual({ queues: {}, error: null });
  });

  it('appends, so the queue is a plan in order', () => {
    let queues: PromptQueues = {};
    ({ queues } = enqueuePrompt(queues, 1, 'first'));
    ({ queues } = enqueuePrompt(queues, 1, 'second'));
    expect(queues[1]).toEqual(['first', 'second']);
  });

  it('keeps sessions apart', () => {
    let queues: PromptQueues = {};
    ({ queues } = enqueuePrompt(queues, 1, 'a'));
    ({ queues } = enqueuePrompt(queues, 2, 'b'));
    expect(queues).toEqual({ 1: ['a'], 2: ['b'] });
  });

  it('refuses past the cap and says so rather than dropping silently', () => {
    let queues: PromptQueues = {};
    for (let i = 0; i < MAX_QUEUED_PROMPTS; i += 1) {
      ({ queues } = enqueuePrompt(queues, 1, `step ${i}`));
    }
    const { queues: after, error } = enqueuePrompt(queues, 1, 'one more');
    expect(error).toContain(String(MAX_QUEUED_PROMPTS));
    expect(after[1]).toHaveLength(MAX_QUEUED_PROMPTS);
  });

  it('refuses an overlong prompt and names both numbers', () => {
    const { error } = enqueuePrompt({}, 1, 'x'.repeat(MAX_PROMPT_CHARS + 1));
    expect(error).toContain(String(MAX_PROMPT_CHARS + 1));
    expect(error).toContain(String(MAX_PROMPT_CHARS));
  });
});

describe('dequeuePrompt', () => {
  it('takes the oldest and returns the queue already without it', () => {
    // The removal is not optional: a prompt that stayed queued after being sent
    // would be resent on every later turn, forever.
    const { queues, next } = dequeuePrompt({ 1: ['first', 'second'] }, 1);
    expect(next).toBe('first');
    expect(queues[1]).toEqual(['second']);
  });

  it('drops the key when the last entry leaves', () => {
    const { queues } = dequeuePrompt({ 1: ['only'] }, 1);
    expect(queues).toEqual({});
  });

  it('is a no-op for a session with nothing queued', () => {
    const queues = { 2: ['x'] };
    expect(dequeuePrompt(queues, 1)).toEqual({ queues, next: null });
  });
});

describe('removeQueuedPrompt', () => {
  it('drops one entry by position', () => {
    expect(removeQueuedPrompt({ 1: ['a', 'b', 'c'] }, 1, 1)[1]).toEqual(['a', 'c']);
  });

  it('ignores an index that is not there', () => {
    const queues = { 1: ['a'] };
    expect(removeQueuedPrompt(queues, 1, 5)).toBe(queues);
    expect(removeQueuedPrompt(queues, 1, -1)).toBe(queues);
    expect(removeQueuedPrompt(queues, 9, 0)).toBe(queues);
  });
});

describe('clearPromptQueue', () => {
  it('removes the session and leaves the others', () => {
    expect(clearPromptQueue({ 1: ['a'], 2: ['b'] }, 1)).toEqual({ 2: ['b'] });
  });

  it('returns the same object when there was nothing to clear', () => {
    const queues = { 2: ['b'] };
    expect(clearPromptQueue(queues, 1)).toBe(queues);
  });
});

describe('queuedCount', () => {
  it('is zero for a session with no queue', () => {
    expect(queuedCount({}, 1)).toBe(0);
    expect(queuedCount({ 1: ['a', 'b'] }, 1)).toBe(2);
  });
});

describe('shouldDeliver', () => {
  const base = {
    status: 'waiting',
    previous: 'active',
    capabilities: capable(),
    queued: 1,
  } as const;

  it('delivers on an authoritative active → waiting transition with something queued', () => {
    expect(shouldDeliver(base)).toBe(true);
  });

  it('does not deliver on a standing waiting', () => {
    // The event fires on re-emission and on a scan reconciling a status the
    // store already had; without this the whole queue empties into one turn.
    expect(shouldDeliver({ ...base, previous: 'waiting' })).toBe(false);
  });

  it('does not deliver when a dormant tab is restored', () => {
    // `ended → waiting` is a resumed tab painting its "welcome back" prompt,
    // not a turn that finished — step two would go out before step one ran.
    expect(shouldDeliver({ ...base, previous: 'ended' })).toBe(false);
    expect(shouldDeliver({ ...base, previous: undefined })).toBe(false);
  });

  it('does not type into an approval dialog', () => {
    expect(shouldDeliver({ ...base, pendingApproval: 'Bash: rm -rf build' })).toBe(false);
    expect(shouldDeliver({ ...base, pendingApproval: null })).toBe(true);
  });

  it('does not deliver on any other status', () => {
    for (const status of ['active', 'ended', 'crashed'] as const) {
      expect(shouldDeliver({ ...base, status })).toBe(false);
    }
  });

  it('refuses a tool whose status is inferred from the screen', () => {
    // The exclusion that matters most: for a heuristic tool, `waiting` means
    // "the screen stopped changing", which is also what a long tool call looks
    // like. Being right often enough is what makes it dangerous.
    expect(shouldDeliver({ ...base, capabilities: capable({ authoritative_state: false }) })).toBe(
      false,
    );
    // And an unknown tool is treated as the unsafe case, not the safe one.
    expect(shouldDeliver({ ...base, capabilities: undefined })).toBe(false);
  });

  it('does nothing when nothing is queued', () => {
    expect(shouldDeliver({ ...base, queued: 0 })).toBe(false);
  });
});

describe('queueUnavailableReason', () => {
  it('allows a session whose tool reports its own state', () => {
    expect(queueUnavailableReason(session(), capable())).toBeNull();
  });

  it('explains a shell rather than silently accepting one', () => {
    expect(queueUnavailableReason(session({ tool: 'shell' }), capable())).toContain('shell');
  });

  it('explains a heuristic tool in terms of what it cannot know', () => {
    const reason = queueUnavailableReason(
      session({ tool: 'pi' }),
      capable({ id: 'pi', authoritative_state: false }),
    );
    // Its display name, not the raw id — two spellings of one tool reach
    // these rows, and a sentence about trust is the wrong place to meet the
    // second one.
    expect(reason).toContain('Pi');
    expect(reason).toContain('turn has actually ended');
  });

  it('allows a session whose capabilities have not arrived yet', () => {
    // The fetch is in flight on first render; greying the box out and then
    // enabling it would be a worse answer than letting the delivery rule — the
    // one that actually gates sending — decide.
    expect(queueUnavailableReason(session(), undefined)).toBeNull();
  });

  it('reports having no session at all', () => {
    expect(queueUnavailableReason(undefined, capable())).toContain('No session');
  });
});

describe('submittable', () => {
  it('appends a carriage return, because nobody is there to press Enter', () => {
    expect(submittable('run the tests')).toBe('run the tests\r');
  });

  it('wraps a multi-line prompt in one bracketed paste, then a single Enter', () => {
    // Raw newlines reach a batching TUI as separate reads: the first acts as
    // Enter and the rest is typed into an agent that has already started. The
    // markers state the paste's extent, so one Enter submits the whole text.
    expect(submittable('step one\nstep two', true)).toBe('\x1b[200~step one\nstep two\x1b[201~\r');
  });

  it('leaves a single-line prompt un-wrapped even when the tab wants bracketed paste', () => {
    // A genuinely one-line prompt must submit exactly as it always has.
    expect(submittable('run the tests', true)).toBe('run the tests\r');
  });
});
