import type { Tool } from '../types';

/**
 * "No cost data" tag rendered wherever a session with no recorded token
 * usage would otherwise show a blank or `$0.00` figure — a zero here would
 * be silence, not free, the same rule `hasUsage()` enforces one level up.
 *
 * `tool` is accepted for call-site compatibility but no longer branches the
 * message: no supported tool is exempt from recording usage now.
 */
export default function NoCostBadge({ tool: _tool }: { tool?: Tool }) {
  return (
    <span
      data-testid="no-cost-data-badge"
      title="This session has no recorded token usage, so no cost figure can be produced."
      style={{
        display: 'inline-block',
        marginInlineStart: '0.5em',
        padding: '1px 6px',
        fontSize: '0.75em',
        border: '1px solid var(--border-subtle, rgba(128,128,128,0.4))',
        borderRadius: 4,
        color: 'var(--text-muted, #888)',
        whiteSpace: 'nowrap',
      }}
    >
      no cost data
    </span>
  );
}
