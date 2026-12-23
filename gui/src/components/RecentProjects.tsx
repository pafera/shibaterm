import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useDomainStore } from '../stores/domain';
import { RecentProjectEntry, Session } from '../types';
import { isLiveSessionStatus } from '../lib/selection';
import { toolDisplayName } from '../lib/tool';
import { parentDirLabel } from '../lib/paths';
import { timeAgo } from '../lib/time';
import { logRejection } from '../lib/diagnosticLog';
import styles from './RecentProjects.module.css';

interface RecentProjectsProps {
  onResume: (session: Session) => void;
  // Notifies the parent when the entries list flips empty/non-empty; lifted
  // up because DetailPanel's onboarding hint lives outside this subtree.
  onEmptyChange?: (isEmpty: boolean) => void;
}

export default function RecentProjects({ onResume, onEmptyChange }: RecentProjectsProps) {
  // `null` until the first read lands, distinct from an empty list — else
  // the first frame flashes the onboarding hint at every user who has one.
  const [entries, setEntries] = useState<RecentProjectEntry[] | null>(null);
  const sessions = useDomainStore((s) => s.sessions);

  // Fingerprint the live sessions so the list refetches when anything
  // materially changes (new session, status flip, deletion, title).
  const sessionsFingerprint = sessions
    .map((s) => `${s.id}:${s.status}:${s.ended_at ?? ''}:${s.title ?? ''}`)
    .join(',');

  useEffect(() => {
    let cancelled = false;
    invoke<RecentProjectEntry[]>('list_recent_projects', { limit: 20 })
      .then((result) => {
        if (!cancelled) setEntries(result);
      })
      .catch(logRejection('list_recent_projects'));
    return () => {
      cancelled = true;
    };
  }, [sessionsFingerprint]);

  // Mirror empty/non-empty up to the parent, only once there's an answer —
  // reporting "empty" mid-flight is what caused the flash.
  useEffect(() => {
    if (entries !== null) onEmptyChange?.(entries.length === 0);
  }, [entries, onEmptyChange]);

  // Re-apply title updates that arrive while mounted (same pattern as
  // DetailPanel).
  useEffect(() => {
    let cancelled = false;
    const unlisten = listen<{ session_id: number; title: string }>(
      'session_title_updated',
      (event) => {
        if (cancelled) return;
        const { session_id, title } = event.payload;
        setEntries(
          (prev) =>
            prev?.map((e) =>
              e.latest_session.id === session_id
                ? { ...e, latest_session: { ...e.latest_session, title } }
                : e,
            ) ?? null,
        );
      },
    );
    return () => {
      cancelled = true;
      void unlisten.then((fn) => fn());
    };
  }, []);

  // Genuinely absent, not placeheld: a "Loading…" line under the logo would
  // be the first thing a new user reads.
  if (entries === null || entries.length === 0) return null;

  return (
    <div className={styles.list}>
      <div className={styles.heading}>Recent Projects</div>
      {entries.map((entry) => {
        const { project, latest_session: session, last_active_at } = entry;
        const isLive = isLiveSessionStatus(session.status);
        const glyph = isLive ? '●' : '○';
        const glyphColor = isLive
          ? session.status === 'active'
            ? 'var(--ui-accent-primary)'
            : 'var(--ui-status-waiting)'
          : 'var(--ui-text-muted)';

        return (
          <button
            key={session.id}
            type="button"
            onClick={() => onResume(session)}
            className={styles.row}
          >
            <div>
              <span className={styles.glyph} style={{ color: glyphColor }}>
                {glyph}
              </span>{' '}
              <span>
                {toolDisplayName(session.tool)} · {project.name} · {timeAgo(last_active_at)}
              </span>
            </div>
            <div className={styles.path}>{parentDirLabel(project.path)}</div>
            {session.title && <div className={styles.title}>{session.title}</div>}
          </button>
        );
      })}
    </div>
  );
}
