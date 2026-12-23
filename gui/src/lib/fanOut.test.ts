import { describe, expect, it } from 'vitest';
import { MAX_FANOUT_TARGETS, describePlan, planFanOut, type FanOutPlan } from './fanOut';

/** Narrow the union in one place so each assertion stays about the plan. */
function plan(input: { tools: string[]; branches: string[] }): FanOutPlan {
  const result = planFanOut(input);
  if (typeof result === 'string') throw new Error(`expected a plan, got refusal: ${result}`);
  return result;
}

function refusal(input: { tools: string[]; branches: string[] }): string {
  const result = planFanOut(input);
  if (typeof result !== 'string') throw new Error('expected a refusal, got a plan');
  return result;
}

describe('planFanOut', () => {
  it('runs a single tool in place when no branch is named', () => {
    expect(plan({ tools: ['claude-code'], branches: [] }).targets).toEqual([
      { tool: 'claude-code', branch: null },
    ]);
  });

  it('pairs one tool with each branch', () => {
    expect(plan({ tools: ['claude-code'], branches: ['try-a', 'try-b'] }).targets).toEqual([
      { tool: 'claude-code', branch: 'try-a' },
      { tool: 'claude-code', branch: 'try-b' },
    ]);
  });

  it('gives every tool its own worktree when several share a branch name', () => {
    // The collision this exists to prevent: two agents in one checkout produce
    // one diff made of both their edits.
    expect(plan({ tools: ['claude-code', 'codex'], branches: ['attempt'] }).targets).toEqual([
      { tool: 'claude-code', branch: 'attempt-claude-code' },
      { tool: 'codex', branch: 'attempt-codex' },
    ]);
  });

  it('is tool-major across the cross product', () => {
    const targets = plan({ tools: ['a', 'b'], branches: ['x', 'y'] }).targets;
    expect(targets.map((t) => `${t.tool}/${t.branch}`)).toEqual([
      'a/x-a',
      'a/y-a',
      'b/x-b',
      'b/y-b',
    ]);
  });

  it('drops blanks and duplicates while keeping the chosen order', () => {
    expect(plan({ tools: [' codex ', '', 'codex'], branches: [' t ', 't', ''] }).targets).toEqual([
      { tool: 'codex', branch: 't' },
    ]);
  });

  it('refuses with no tools', () => {
    expect(refusal({ tools: [], branches: ['x'] })).toMatch(/at least one tool/);
    expect(refusal({ tools: ['  '], branches: [] })).toMatch(/at least one tool/);
  });

  it('refuses several agents in one directory', () => {
    expect(refusal({ tools: ['claude-code', 'codex'], branches: [] })).toMatch(
      /own worktree|single diff/,
    );
  });

  it('refuses more targets than it will start at once', () => {
    const tools = Array.from({ length: MAX_FANOUT_TARGETS + 1 }, (_, i) => `tool-${i}`);
    expect(refusal({ tools, branches: ['b'] })).toMatch(
      new RegExp(`${MAX_FANOUT_TARGETS} is the most`),
    );
  });

  it('allows exactly the cap', () => {
    const tools = Array.from({ length: MAX_FANOUT_TARGETS }, (_, i) => `tool-${i}`);
    expect(plan({ tools, branches: ['b'] }).targets).toHaveLength(MAX_FANOUT_TARGETS);
  });
});

describe('describePlan', () => {
  it('names the branch for a single worktree session', () => {
    expect(describePlan(plan({ tools: ['codex'], branches: ['fix'] }))).toBe(
      'Start 1 codex session on a new worktree, fix.',
    );
  });

  it('says "here" when nothing is branched', () => {
    expect(describePlan(plan({ tools: ['codex'], branches: [] }))).toBe(
      'Start 1 codex session here.',
    );
  });

  it('leads with the count for a real fan-out', () => {
    // The count is the part people check before N worktrees appear on disk.
    expect(describePlan(plan({ tools: ['a', 'b'], branches: ['x'] }))).toBe(
      'Start 2 sessions (a, b), each on its own new worktree.',
    );
  });
});
