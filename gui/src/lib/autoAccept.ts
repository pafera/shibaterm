/**
 * What "auto accept" actually does to each AI tool's launch. The backend builds argv; this
 * copy exists so the UI can *name* the mechanism in the enable confirmation and tab badge.
 *
 * `autoAcceptGrantsMatchBackend` locks the two lists by tool id, not value, so a wrong string
 * still needs a human to catch it.
 */
export type AutoAcceptGrant =
  /** A CLI flag appended to argv, e.g. `--dangerously-skip-permissions`. */
  | { kind: 'flag'; text: string }
  /** An environment variable set on the child process. */
  | { kind: 'env'; text: string };

/**
 * The auto-accept mechanism for a tool, or `null` when the tool has no such
 * concept (`shell`, `pi`, `shibacode`, unknown custom CLIs).
 *
 * Matching is substring-based, not exact.
 */
export function autoAcceptGrant(tool: string): AutoAcceptGrant | null {
  const t = tool.toLowerCase();
  if (t.includes('claude')) return { kind: 'flag', text: '--dangerously-skip-permissions' };
  if (t.includes('copilot')) return { kind: 'flag', text: '--allow-all-tools' };
  if (t.includes('codex'))
    return { kind: 'flag', text: '--dangerously-bypass-approvals-and-sandbox' };
  if (t.includes('opencode')) return { kind: 'env', text: 'OPENCODE_PERMISSION={"*":"allow"}' };
  return null;
}

/**
 * One-line description of what enabling auto-accept will do to `tool`, for the
 * confirmation dialog and the settings hint. Falls back to a generic sentence
 * for tools with no known mechanism, because the project setting still applies
 * to whatever the user starts in that project later.
 */
export function describeAutoAccept(tool: string | null): string {
  const grant = tool ? autoAcceptGrant(tool) : null;
  if (!grant) return 'Skips tool approval prompts on resume';
  return grant.kind === 'flag' ? `Appends ${grant.text} on resume` : `Sets ${grant.text} on resume`;
}
