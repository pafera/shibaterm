import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { ForkLineage as ForkLineageData, Session } from '../../types';
import { useUiStore } from '../../stores/ui';
import { toolDisplayName } from '../../lib/tool';
import styles from '../DetailPanel.module.css';

interface ForkLineageProps {
  session: Session;
}

/** How one related session reads on a lineage button. */
function sessionLabel(session: Session): string {
  return session.title
    ? `${toolDisplayName(session.tool)} — ${session.title}`
    : toolDisplayName(session.tool);
}

/**
 * Where this session's conversation came from, and what came from it.
 *
 * `parent_session_id` only ever named the parent, so a chain of forks was
 * only walkable one link backwards at a time; `get_fork_lineage` answers
 * both directions in one call. A fan-out's siblings are a *different*
 * relation (`fan_out_group`, not parent/child) and get their own small tree
 * below the strip, reusing `list_fan_out_group` rather than a second query.
 */
export default function ForkLineage({ session }: ForkLineageProps) {
  const [lineage, setLineage] = useState<ForkLineageData | null>(null);
  const [group, setGroup] = useState<Session[] | null>(null);
  const setSelection = useUiStore((s) => s.setSelection);

  useEffect(() => {
    let cancelled = false;
    setLineage(null);
    invoke<ForkLineageData>('get_fork_lineage', { sessionId: session.id })
      .then((result) => {
        if (!cancelled) setLineage(result);
      })
      .catch(() => {
        // Not worth a banner: the rest of the panel still answers everything it did before.
        if (!cancelled) setLineage({ parent: null, children: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [session.id]);

  useEffect(() => {
    if (session.fan_out_group === null) {
      setGroup(null);
      return;
    }
    let cancelled = false;
    const fanOutGroup = session.fan_out_group;
    invoke<Session[]>('list_fan_out_group', { group: fanOutGroup })
      .then((rows) => {
        if (!cancelled) setGroup(rows);
      })
      .catch(() => {
        if (!cancelled) setGroup([]);
      });
    return () => {
      cancelled = true;
    };
  }, [session.fan_out_group]);

  const select = (id: number) => setSelection({ kind: 'session', id });

  const hasLineage = lineage !== null && (lineage.parent !== null || lineage.children.length > 0);
  const hasFanOut = group !== null && group.length > 1;
  if (!hasLineage && !hasFanOut) return null;

  return (
    <section className={styles.lineage} aria-label="Fork lineage">
      {lineage?.parent && (
        <div className={styles.lineageRow}>
          <span className={styles.lineageLabel}>Forked from</span>
          <button
            type="button"
            className={styles.lineageLink}
            onClick={() => select(lineage.parent!.id)}
          >
            {sessionLabel(lineage.parent)}
          </button>
        </div>
      )}
      {lineage && lineage.children.length > 0 && (
        <div className={styles.lineageRow}>
          <span className={styles.lineageLabel}>Forked into</span>
          <div className={styles.lineageChildren}>
            {lineage.children.map((child) => (
              <button
                key={child.id}
                type="button"
                className={styles.lineageLink}
                onClick={() => select(child.id)}
              >
                {sessionLabel(child)}
              </button>
            ))}
          </div>
        </div>
      )}
      {hasFanOut && group && (
        <div className={styles.lineageRow}>
          <span className={styles.lineageLabel}>Fan-out</span>
          <ul className={styles.lineageTree} aria-label="Fan-out group">
            {group.map((sibling) => (
              <li
                key={sibling.id}
                className={styles.lineageTreeItem}
                data-current={sibling.id === session.id}
              >
                <button
                  type="button"
                  className={styles.lineageLink}
                  onClick={() => select(sibling.id)}
                  disabled={sibling.id === session.id}
                >
                  {sibling.git_branch ?? sessionLabel(sibling)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
