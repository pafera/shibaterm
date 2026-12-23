import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useUiStore } from '../stores/ui';
import { notifyError } from '../lib/notifications';
import styles from './Banners.module.css';

/**
 * Undo affordance for a delete still inside its window. Backend holds the rows and defers the
 * unrecoverable filesystem work for the same window.
 *
 * Countdown renders from `expiresAt`, not a stored counter, so a re-render
 * never resets it and the store holds no per-second state.
 */
export default function UndoBanner({ onUndone }: { onUndone: () => void }) {
  const pendingUndo = useUiStore((s) => s.pendingUndo);
  const clearUndo = useUiStore((s) => s.clearUndo);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);

  const token = pendingUndo?.token;
  const expiresAt = pendingUndo?.expiresAt;

  useEffect(() => {
    if (token === undefined || expiresAt === undefined) return;
    const tick = window.setInterval(() => setNow(Date.now()), 250);
    // Self-dismiss on expiry, token-matched so it can't dismiss a newer
    // delete's banner that replaced this one.
    const done = window.setTimeout(() => clearUndo(token), Math.max(0, expiresAt - Date.now()));
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(done);
    };
  }, [token, expiresAt, clearUndo]);

  if (!pendingUndo) return null;

  const secondsLeft = Math.max(0, Math.ceil((pendingUndo.expiresAt - now) / 1000));

  const handleUndo = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const restored = await invoke<boolean>('undo_delete', { token: pendingUndo.token });
      if (restored) {
        onUndone();
      } else {
        // The window closed between render and click. Not an error — say so
        // plainly rather than raising a failure banner over a race.
        notifyError('Undo window expired', 'The delete has already been committed.');
      }
    } catch (e) {
      notifyError('Failed to undo delete', e);
    } finally {
      setBusy(false);
      clearUndo(pendingUndo.token);
    }
  };

  return (
    <div role="status" aria-live="polite" className={styles.undo}>
      <span>
        {pendingUndo.label} deleted
        {/* The countdown ticks every second; left inside the live region it
            would re-announce the whole banner each second. Hidden from the
            accessibility tree, the announcement is the deletion alone. */}
        <span className={styles.undoCountdown} aria-hidden="true">
          {secondsLeft}s
        </span>
      </span>
      <button
        type="button"
        onClick={() => {
          void handleUndo();
        }}
        disabled={busy}
        className={styles.undoButton}
      >
        {busy ? 'Undoing…' : 'Undo'}
      </button>
      <button
        type="button"
        onClick={() => clearUndo(pendingUndo.token)}
        aria-label="Dismiss undo"
        className={styles.dismiss}
      >
        ×
      </button>
    </div>
  );
}
