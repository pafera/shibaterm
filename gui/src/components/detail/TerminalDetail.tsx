import { lazy, Suspense, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import type { Project, Session, SupportingTerminal } from '../../types';
import { timeAgo } from '../../lib/time';
import { notifyError } from '../../lib/notifications';
import { onSubmitKey } from '../../lib/imeSubmit';
import { useDomainStore } from '../../stores/domain';
import { useUiStore } from '../../stores/ui';
import { useCloseTab } from '../../hooks/useCloseTab';
import styles from '../DetailPanel.module.css';

// Lazy: collapsed by default, so its own chunk load lands well before anyone opens it.
const PtyDiagnostics = lazy(() => import('./PtyDiagnostics'));

/**
 * The detail panel for a supporting terminal, for `Selection`'s `terminal` kind.
 *
 * Four facts, which are all a shell has: name, what's running, where, and
 * which session it belongs to. Label is editable here because it's otherwise
 * written only by the OSC-title watcher.
 */
export default function TerminalDetail({
  terminal,
  session,
  project,
}: {
  terminal: SupportingTerminal;
  session: Session | undefined;
  project: Project | undefined;
}) {
  const { activeProcess } = useDomainStore(
    useShallow((s) => ({ activeProcess: s.terminalActiveProcesses[terminal.id] ?? null })),
  );
  const setSelection = useUiStore((s) => s.setSelection);
  const closeTab = useCloseTab();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const commit = async (next: string) => {
    setEditing(false);
    const trimmed = next.trim();
    if (trimmed === terminal.label.trim()) return;
    try {
      await invoke('set_terminal_label', { terminalId: terminal.id, label: trimmed });
      // Optimistic, unlike `rename_session`: no backend event announces a label change.
      useDomainStore.getState().updateTerminalLabel(terminal.id, trimmed);
    } catch (err) {
      notifyError('Could not rename this terminal', err);
    }
  };

  return (
    <div className={styles.panel} role="region" aria-label={`Terminal details: ${terminal.label}`}>
      <div className={styles.group}>
        <div className={styles.groupLabel}>Terminal</div>
        {editing ? (
          <input
            autoFocus
            value={draft}
            aria-label="Terminal name"
            className={styles.sessionSummaryInput}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void commit(draft)}
            onKeyDown={(e) => {
              onSubmitKey(e, () => void commit(draft));
              // Escape abandons the edit before the blur handler can commit it.
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <button
            type="button"
            className={styles.sessionSummaryButton}
            onClick={() => {
              setDraft(terminal.label);
              setEditing(true);
            }}
            title="Rename this terminal"
            aria-label={`Rename terminal: ${terminal.label}`}
          >
            {terminal.label}
          </button>
        )}
      </div>

      <div className={styles.group}>
        <div className={styles.groupLabel}>Running</div>
        {/* Absent means the shell is at its prompt — a real answer, not a gap. */}
        <div className={styles.hint}>
          {activeProcess ? (
            <code className={styles.hintCode}>{activeProcess}</code>
          ) : (
            'At the prompt'
          )}
        </div>
      </div>

      <div className={styles.group}>
        <div className={styles.groupLabel}>Directory</div>
        <div className={styles.hint}>
          <code className={styles.hintCode}>{session?.cwd ?? 'Unknown'}</code>
        </div>
      </div>

      <div className={styles.group}>
        <div className={styles.groupLabel}>Belongs to</div>
        <div className={styles.hint}>
          {session ? (
            <button
              type="button"
              className={styles.resetLink}
              onClick={() => setSelection({ kind: 'session', id: session.id })}
            >
              {session.title ?? project?.name ?? `Session ${session.id}`}
            </button>
          ) : (
            'A session that is no longer listed'
          )}
        </div>
        <div className={styles.hint}>Opened {timeAgo(terminal.created_at)}</div>
      </div>

      <Suspense fallback={null}>
        <PtyDiagnostics sessionId={-terminal.id} />
      </Suspense>

      <div className={styles.group}>
        {/* Via `useCloseTab`, which owns teardown — the raw store action would leave the PTY running. */}
        <button
          type="button"
          className={styles.dangerButton}
          onClick={() => void closeTab(-terminal.id)}
        >
          Close terminal
        </button>
      </div>
    </div>
  );
}
