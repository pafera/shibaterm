import { describe, it, expect } from 'vitest';
import { capabilityBadge, capabilitySummary, missingCapabilities } from './toolCapabilities';
import type { ToolCapabilities } from '../types';

const caps = (over: Partial<ToolCapabilities> = {}): ToolCapabilities => ({
  id: 'claude-code',
  display_name: 'Claude Code',
  available: true,
  builtin: true,
  can_resume: true,
  can_fork: true,
  has_auto_accept: true,
  authoritative_state: true,
  tracks_usage: true,
  auto_titles: true,
  discoverable: true,
  ...over,
});

describe('missingCapabilities', () => {
  it('says nothing about a fully capable tool', () => {
    expect(missingCapabilities(caps())).toEqual([]);
  });

  it('names what a gap actually costs, not the flag that is false', () => {
    // "tracks_usage: false" tells a user nothing. "no cost estimate and no
    // budget enforcement" tells them whether they care.
    const [line] = missingCapabilities(caps({ tracks_usage: false }));
    expect(line).toContain('no cost estimate and no budget enforcement');
  });

  it('orders gaps by what a user notices soonest', () => {
    // A tool that cannot resume changes how you work with it; one that only
    // lacks discovery costs nothing you will observe today.
    const lines = missingCapabilities(
      caps({ can_resume: false, discoverable: false, tracks_usage: false }),
    );
    expect(lines[0]).toContain('every launch starts a new conversation');
    expect(lines[lines.length - 1]).toContain('not imported');
  });
});

describe('capabilitySummary', () => {
  it('is silent for a fully capable tool that is installed', () => {
    // A tooltip on every chip saying "everything works" trains people to stop
    // reading tooltips, and the one that matters goes unread with them.
    expect(capabilitySummary(caps())).toBeNull();
  });

  it('leads with the missing binary, which outranks every other gap', () => {
    const text = capabilitySummary(caps({ available: false, tracks_usage: false })) ?? '';
    expect(text).toBe('Claude Code was not found on your PATH');
  });

  it('names the tool and joins its gaps into one sentence', () => {
    const text = capabilitySummary(caps({ tracks_usage: false, auto_titles: false })) ?? '';
    expect(text.startsWith('Claude Code:')).toBe(true);
    expect(text).toContain('no token counts');
    expect(text).toContain('generic label');
  });
});

describe('capabilityBadge', () => {
  it('has room for one gap and picks the most-noticed one', () => {
    expect(capabilityBadge(caps({ available: false }))).toBe('not on PATH');
    expect(capabilityBadge(caps({ can_resume: false }))).toBe('no resume');
    expect(capabilityBadge(caps({ tracks_usage: false }))).toBe('no token counts');
    expect(capabilityBadge(caps({ authoritative_state: false }))).toBe('inferred status');
  });

  it('prefers the more severe gap when several apply', () => {
    expect(capabilityBadge(caps({ available: false, can_resume: false }))).toBe('not on PATH');
    expect(capabilityBadge(caps({ can_resume: false, tracks_usage: false }))).toBe('no resume');
  });

  it('is absent for a tool with nothing to disclose', () => {
    expect(capabilityBadge(caps())).toBeNull();
    // A gap the badge has no room for still leaves the chip clean — the
    // tooltip and the caveat line carry it.
    expect(capabilityBadge(caps({ discoverable: false }))).toBeNull();
  });
});
