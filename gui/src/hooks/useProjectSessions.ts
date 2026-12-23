import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Session } from '../types';
import { notifyError } from '../lib/notifications';

/**
 * Every session belonging to `projectId`, kept current as titles arrive.
 *
 * Returns `[sessions, setSessions]` — the setter is exposed because deleting a
 * session has to drop the row optimistically, and this list is the only place
 * ended sessions live (the store holds active/waiting rows only).
 */
export function useProjectSessions(projectId: number | null) {
  const [sessions, setSessions] = useState<Session[]>([]);

  useEffect(() => {
    if (projectId === null) {
      setSessions([]);
      return;
    }
    // Stale-response guard: a fast project switch can leave project A's slow
    // list_sessions resolving after project B was selected. `cancelled` drops
    // the late response so A's rows can't bleed into B.
    let cancelled = false;
    invoke<Session[]>('list_sessions', { projectId })
      .then((rows) => {
        if (!cancelled) setSessions(rows);
      })
      .catch((err) => {
        if (!cancelled) notifyError('Failed to load sessions', err);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Re-apply title updates that arrive after the initial fetch.
  useEffect(() => {
    if (projectId === null) return;
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;
    void listen<{ session_id: number; title: string }>('session_title_updated', (event) => {
      const { session_id, title } = event.payload;
      setSessions((prev) => prev.map((s) => (s.id === session_id ? { ...s, title } : s)));
    }).then((fn) => {
      if (cancelled) {
        // Unmounted before this promise resolved — clean up now.
        fn();
      } else {
        unlistenFn = fn;
      }
    });
    return () => {
      cancelled = true;
      if (unlistenFn) unlistenFn();
    };
  }, [projectId]);

  return [sessions, setSessions] as const;
}
