import { describe, it, expect } from 'vitest';
import {
  displayStatus,
  explainStatus,
  statusDot,
  statusLabel,
  isKnownStatus,
  UNKNOWN_STATUS_DOT,
} from './sessionStatus';

describe('statusDot', () => {
  it('gives each known status a distinct glyph and colour', () => {
    const known = ['active', 'waiting', 'ended', 'crashed'] as const;
    const chars = known.map((s) => statusDot(s).char);
    expect(new Set(chars).size).toBe(known.length);
    // Shape, not just colour — the sidebar must read without colour vision.
    expect(chars).toEqual(['●', '◉', '○', '✕']);
  });

  it('falls back to the neutral marker for an unrecognised status', () => {
    // The forward-compat case: a DB written by a newer build that added a
    // status this build has never heard of.
    expect(statusDot('paused')).toEqual(UNKNOWN_STATUS_DOT);
    expect(statusDot('paused').char).toBe('?');
  });

  it('never returns undefined, so call sites can index the result directly', () => {
    // Sidebar does `statusDot(s).color`. A partial lookup would throw on
    // exactly the rows this fallback exists for.
    for (const s of ['', 'PAUSED', 'crashed ', 'aborted', '__proto__']) {
      expect(() => statusDot(s).color).not.toThrow();
      expect(typeof statusDot(s).color).toBe('string');
    }
  });

  it('does not treat an unknown status as crashed', () => {
    // The specific regression: `_ => Crashed` made a perfectly fine session
    // display as the most alarming state the UI has.
    expect(statusDot('paused')).not.toEqual(statusDot('crashed'));
  });
});

describe('isKnownStatus', () => {
  it('accepts the four known statuses and rejects anything else', () => {
    expect(isKnownStatus('active')).toBe(true);
    expect(isKnownStatus('crashed')).toBe(true);
    expect(isKnownStatus('paused')).toBe(false);
    // Inherited Object properties must not read as known statuses.
    expect(isKnownStatus('toString')).toBe(false);
    expect(isKnownStatus('constructor')).toBe(false);
  });
});

describe('statusLabel', () => {
  it('names the known statuses', () => {
    expect(statusLabel('waiting')).toBe('Waiting for input');
    expect(statusLabel('ended')).toBe('Ended');
  });

  it('surfaces the raw value for an unknown status', () => {
    // Whoever debugs this needs to know *which* status it was.
    expect(statusLabel('paused')).toContain('paused');
  });
});

describe('displayStatus', () => {
  it('shows a waiting session blocked on approval as its own status', () => {
    expect(displayStatus({ status: 'waiting', pending_approval: 'Bash: rm -rf build' })).toBe(
      'approval',
    );
    expect(displayStatus({ status: 'waiting', pending_approval: null })).toBe('waiting');
    // A stale question on any other status is ignored.
    expect(displayStatus({ status: 'active', pending_approval: 'x' })).toBe('active');
  });

  it('gives approval a glyph of its own and a label', () => {
    expect(statusDot('approval').char).not.toBe(statusDot('waiting').char);
    expect(statusLabel('approval')).toBe('Needs approval');
  });
});

describe('explainStatus', () => {
  const session = (status: string, pendingApproval: string | null = null) => ({
    status,
    pending_approval: pendingApproval,
  });

  it('leads with stuck over every other reason', () => {
    const text = explainStatus(session('active'), { kind: 'thinking', detail: null }, 5000, 65000);
    expect(text).toMatch(/stuck/);
    expect(text).toMatch(/1m/);
  });

  it('names the pending approval question', () => {
    expect(explainStatus(session('waiting', 'Bash: rm -rf build'), undefined, undefined, 0)).toBe(
      'approve: Bash: rm -rf build',
    );
  });

  it('names the running tool while active', () => {
    expect(
      explainStatus(session('active'), { kind: 'running_tool', detail: 'npm test' }, undefined, 0),
    ).toBe('running: npm test');
  });

  it('says the assistant is thinking', () => {
    expect(explainStatus(session('active'), { kind: 'thinking', detail: null }, undefined, 0)).toBe(
      'thinking',
    );
  });

  it('falls back to a plain "working" for any other active activity, including none reported yet', () => {
    expect(explainStatus(session('active'), undefined, undefined, 0)).toBe('working');
    expect(
      explainStatus(session('active'), { kind: 'awaiting_input', detail: null }, undefined, 0),
    ).toBe('working');
  });

  it('has nothing to add for an idle waiting session with no approval pending', () => {
    expect(explainStatus(session('waiting'), undefined, undefined, 0)).toBeNull();
  });

  it('has nothing to add for a terminal status — ended/crashed carry no activity signal', () => {
    expect(explainStatus(session('ended'), undefined, undefined, 0)).toBeNull();
    expect(explainStatus(session('crashed'), undefined, undefined, 0)).toBeNull();
    expect(explainStatus(session('paused'), undefined, undefined, 0)).toBeNull();
  });
});
