import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PtyDiagnostics as Diagnostics } from '../../types';
import { logRejection } from '../../lib/diagnosticLog';
import { formatBytes } from '../../lib/storage';
import styles from '../SessionMetrics.module.css';

/** Poll period while the section is open. */
const POLL_MS = 1000;

/**
 * The PTY's output path for a "frozen tab" report: how much the child wrote,
 * what reached the renderer, what was dropped and repainted, and what is
 * owed. Collapsed and unpolled until opened.
 *
 * `sessionId` is the PTY key: a session id, or `-terminal_id` for a shell.
 */
export default function PtyDiagnostics({ sessionId }: { sessionId: number }) {
  const [open, setOpen] = useState(false);
  const [diag, setDiag] = useState<Diagnostics | null>(null);
  const [stateSource, setStateSource] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = () => {
      invoke<Diagnostics | null>('get_pty_diagnostics', { sessionId })
        .then((d) => {
          if (!cancelled) setDiag(d);
        })
        .catch(logRejection('get_pty_diagnostics'));
      // Shell tabs key on `-terminal_id` and have no state watcher at all.
      if (sessionId > 0) {
        invoke<string | null>('get_state_source_diagnosis', { sessionId })
          .then((d) => {
            if (!cancelled) setStateSource(d);
          })
          .catch(logRejection('get_state_source_diagnosis'));
      }
    };
    load();
    const timer = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [open, sessionId]);

  return (
    <details
      className={styles.group}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className={styles.heading}>PTY diagnostics</summary>
      {open && <DiagnosticsRows diag={diag} stateSource={stateSource} />}
    </details>
  );
}

function DiagnosticsRows({
  diag,
  stateSource,
}: {
  diag: Diagnostics | null;
  stateSource: string | null;
}) {
  // Rendered even with no live terminal: a tab that shows nothing is exactly
  // the case this line exists for, and "no live terminal" does not explain
  // why the monitor stopped following it.
  const stateSourceRow = stateSource ? (
    <div className={styles.row}>
      <span className={styles.rowLabel}>State source</span>
      <span className={styles.rowValue}>{stateSource}</span>
    </div>
  ) : null;
  if (!diag) {
    return (
      <>
        {stateSourceRow}
        <div className={styles.note}>No live terminal</div>
      </>
    );
  }
  const rows: [string, string][] = [
    ['Read from child', formatBytes(diag.bytes_read)],
    ['Sent to renderer', formatBytes(diag.bytes_emitted)],
    [
      'Awaiting renderer',
      `${formatBytes(diag.outstanding_credit)} / ${formatBytes(diag.credit_limit)}`,
    ],
    ['Held back', `${formatBytes(diag.held_bytes)} / ${formatBytes(diag.held_limit)}`],
    ['Drops', `${diag.drops} (${formatBytes(diag.bytes_dropped)})`],
    ['Repaints', diag.resync_pending ? `${diag.resyncs}, one owed` : String(diag.resyncs)],
  ];
  return (
    <>
      {stateSourceRow}
      {rows.map(([label, value]) => (
        <div key={label} className={styles.row}>
          <span className={styles.rowLabel}>{label}</span>
          <span className={styles.rowValue}>{value}</span>
        </div>
      ))}
    </>
  );
}
