import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { logRejection } from '../../lib/diagnosticLog';
import styles from '../SessionMetrics.module.css';

/**
 * What this session's agent actually reached for — the only place that
 * records it, since an MCP tool call otherwise leaves no visible trace.
 *
 * Fetched on selection, not stored on the session, matching `SessionGitPanel`:
 * derived from the conversation index, which keeps catching up after a session ends.
 *
 * Renders nothing when the list is empty: an unparsed log, a pre-index
 * session, and a session that called nothing all produce empty, and none
 * deserves a row. "No tools used" would wrongly assert the third case.
 */
export default function SessionTools({ sessionId }: { sessionId: number }) {
  const [tools, setTools] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setTools([]);
    invoke<string[]>('list_conversation_tools', { sessionId })
      .then((names) => {
        if (!cancelled) setTools(names);
      })
      .catch((err) => {
        // Logged, not raised: this is a supplementary row, not worth a banner.
        if (!cancelled) setTools([]);
        logRejection('list_conversation_tools')(err);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (tools.length === 0) return null;

  return (
    <div className={styles.group} role="group" aria-label="Tools this session used">
      <div className={styles.heading}>Tools used</div>
      {tools.map((name) => (
        <div key={name} className={styles.row}>
          <span className={styles.rowLabel}>{isMcpTool(name) ? 'MCP' : 'built-in'}</span>
          {/* Tool name is another program's log text; JSX text node so React escapes it. */}
          <span className={styles.rowValue}>{displayName(name)}</span>
        </div>
      ))}
    </div>
  );
}

/** Claude Code names an MCP tool `mcp__<server>__<tool>`; built-in = local, MCP = reached outside the machine. */
function isMcpTool(name: string): boolean {
  return name.startsWith('mcp__');
}

/** `mcp__linear__create_issue` → `linear · create issue`. */
function displayName(name: string): string {
  if (!isMcpTool(name)) return name;
  const [, server, ...rest] = name.split('__');
  if (!server) return name;
  const tool = rest.join('__').replace(/_/g, ' ');
  return tool ? `${server} · ${tool}` : server;
}
