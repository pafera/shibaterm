import { describe, expect, it } from 'vitest';
import { announcementFor } from './statusAnnounce';

const session = { id: 7, tool: 'claude-code' as const };

describe('announcementFor', () => {
  it('announces a move into waiting', () => {
    expect(announcementFor(session, 'shibaterm', 'waiting', 'active')).toEqual({
      sessionId: 7,
      text: 'shibaterm, claude-code is waiting for input.',
    });
  });

  it('announces finishing and crashing', () => {
    expect(announcementFor(session, 'shibaterm', 'ended', 'active')?.text).toBe(
      'shibaterm, claude-code has finished.',
    );
    expect(announcementFor(session, 'shibaterm', 'crashed', 'active')?.text).toBe(
      'shibaterm, claude-code has crashed.',
    );
  });

  it('stays silent on a move into active', () => {
    // Fires many times a minute during one task and needs no response. This is
    // the transition whose announcement would make the region unusable.
    expect(announcementFor(session, 'shibaterm', 'active', 'waiting')).toBeNull();
  });

  it('stays silent when the status did not actually change', () => {
    // The backend re-asserts status on every scan; without this, a session
    // parked in `waiting` would be re-announced every couple of seconds.
    expect(announcementFor(session, 'shibaterm', 'waiting', 'waiting')).toBeNull();
  });

  it('stays silent when there was no previous status', () => {
    // `undefined` means the store did not hold the session, so nothing moved.
    expect(announcementFor(session, 'shibaterm', 'waiting', undefined)).toBeNull();
  });

  it('stays silent for a session the store does not have', () => {
    expect(announcementFor(undefined, 'shibaterm', 'waiting', 'active')).toBeNull();
  });

  it('falls back to the tool alone when the project has not loaded', () => {
    expect(announcementFor(session, undefined, 'ended', 'active')?.text).toBe(
      'claude-code session has finished.',
    );
  });

  it('says something neutral for a status it does not know', () => {
    // Only reachable if a future status joins the announced set without a
    // phrase. A vague sentence is a better failure than a throw inside a live
    // region.
    expect(announcementFor(session, 'p', 'ended', 'unknown-future-state')?.text).toBe(
      'p, claude-code has finished.',
    );
  });
});
