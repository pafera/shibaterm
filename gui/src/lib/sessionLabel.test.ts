import { describe, it, expect } from 'vitest';
import { sessionAccessibleName, unresolvedTabAccessibleName } from './sessionLabel';

const base = { tool: 'claude-code', auto_accept: false, status: 'active' as const };

describe('sessionAccessibleName', () => {
  it('names the project first, because that is what distinguishes two panes', () => {
    // Every Claude Code session announces the same tool and often the same
    // status. The project is the only part that tells them apart, so it cannot
    // be buried behind either.
    expect(sessionAccessibleName(base, 'shibaterm')).toBe('shibaterm, claude-code session, active');
  });

  it('announces disabled tool approvals ahead of the status', () => {
    // A screen-reader user should not have to hear out the whole label to
    // learn the agent will act without asking. Asserting the position, not
    // just the presence: appending it would satisfy a contains() check and
    // defeat the point.
    const label = sessionAccessibleName({ ...base, auto_accept: true }, 'shibaterm');
    expect(label).toBe('shibaterm, claude-code session, tool approvals disabled, active');
    expect(label.indexOf('approvals disabled')).toBeLessThan(label.indexOf('active'));
  });

  it('says a dormant session is not running rather than reporting its stored status', () => {
    // A restored tab holds no process. Its DB row still says "crashed", which
    // would read as a finished session that somehow kept its tab.
    expect(
      sessionAccessibleName({ ...base, status: 'crashed' }, 'shibaterm', { dormant: true }),
    ).toBe('shibaterm, claude-code session, not running, activate to resume');
  });

  it('keeps the approvals warning on a dormant session', () => {
    expect(
      sessionAccessibleName({ ...base, auto_accept: true }, 'shibaterm', { dormant: true }),
    ).toBe(
      'shibaterm, claude-code session, tool approvals disabled, not running, activate to resume',
    );
  });
});

describe('unresolvedTabAccessibleName', () => {
  it('distinguishes a session tab from a terminal tab by the sign of the id', () => {
    expect(unresolvedTabAccessibleName(4)).toBe('Session 4');
    expect(unresolvedTabAccessibleName(-4)).toBe('Terminal 4');
  });
});
