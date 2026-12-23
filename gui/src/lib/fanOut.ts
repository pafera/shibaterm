/**
 * Fan-out: one prompt, several agents, side by side — the same task in N
 * isolated worktrees, on N different tools, compared as diffs.
 *
 * Nothing here talks to the backend. The plan is a pure function of the
 * form, so the rules that matter (a worktree per variant, never shared; a
 * bounded fan-out; a stable order) are testable without git or a running app.
 */

/** One session the fan-out will create. */
export interface FanOutTarget {
  /** Tool id, as the registry spells it. */
  tool: string;
  /**
   * Branch to create a worktree on, or `null` to run in the base directory.
   * `null` is only ever produced for a single-target plan — two agents editing
   * one working tree is a collision, not a comparison. See `planFanOut`.
   */
  branch: string | null;
}

/** Why a plan could not be built. Shown verbatim; each is a whole sentence. */
export type FanOutRefusal = string;

export interface FanOutPlan {
  targets: FanOutTarget[];
}

/**
 * Upper bound on one fan-out. Not arbitrary: each target is a live PTY, a
 * worktree checkout, and an agent process, and the renderer's mounted-terminal
 * cap is twelve — eight leaves room for the rest of your work.
 */
export const MAX_FANOUT_TARGETS = 8;

/**
 * Turn the form into the list of sessions to create, or into the reason why
 * not.
 *
 * Rule: each target gets its own worktree unless there is exactly one target.
 * Two agents writing to one checkout produce one diff of both edits, which
 * answers nothing — so a multi-target plan with no branch prefix is refused
 * rather than quietly run in place.
 */
export function planFanOut(input: {
  tools: readonly string[];
  /** Branch names, one per variant. Empty means "run in the base directory". */
  branches: readonly string[];
}): FanOutPlan | FanOutRefusal {
  const tools = dedupe(input.tools.map((t) => t.trim()).filter((t) => t !== ''));
  const branches = dedupe(input.branches.map((b) => b.trim()).filter((b) => b !== ''));

  if (tools.length === 0) return 'Pick at least one tool.';

  // Cross product, tool-major: "claude on a, claude on b, codex on a, codex on b".
  const targets: FanOutTarget[] =
    branches.length === 0
      ? tools.map((tool) => ({ tool, branch: null }))
      : tools.flatMap((tool) =>
          branches.map((branch) => ({
            // One worktree per (tool, branch) pair: two tools sharing a branch
            // name would share a checkout, so the tool is folded into it.
            tool,
            branch: tools.length === 1 ? branch : `${branch}-${tool}`,
          })),
        );

  if (targets.length > 1 && targets.some((t) => t.branch === null)) {
    return 'Give a branch name so each agent gets its own worktree — running several in one directory would mix their edits into a single diff.';
  }
  if (targets.length > MAX_FANOUT_TARGETS) {
    return `That is ${targets.length} sessions; ${MAX_FANOUT_TARGETS} is the most a fan-out will start at once.`;
  }
  return { targets };
}

/** First occurrence wins, so the order the user chose things in survives. */
function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/**
 * A one-line description of what a plan will do, for the confirm step — the
 * last thing shown before N worktrees are created on disk.
 */
export function describePlan(plan: FanOutPlan): string {
  const n = plan.targets.length;
  if (n === 1) {
    const [only] = plan.targets;
    return only.branch === null
      ? `Start 1 ${only.tool} session here.`
      : `Start 1 ${only.tool} session on a new worktree, ${only.branch}.`;
  }
  const tools = dedupe(plan.targets.map((t) => t.tool));
  return `Start ${n} sessions (${tools.join(', ')}), each on its own new worktree.`;
}

/**
 * A fresh id for one fan-out's sessions. Generated here, not the backend —
 * the group must be decided before the first session is created, since each
 * is stamped as it's made. `crypto.randomUUID`, not a timestamp — two
 * fan-outs in the same millisecond across windows would otherwise collide.
 */
export function newFanOutGroup(): string {
  return crypto.randomUUID();
}
