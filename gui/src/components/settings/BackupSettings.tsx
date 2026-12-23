import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { formatError } from '../../lib/errors';
import { Helper, SectionHeader } from './controls';
import styles from '../SettingsPanel.module.css';

interface BackupSettingsProps {
  status: { kind: 'ok' | 'err'; text: string } | null;
  onStatusChange: (status: { kind: 'ok' | 'err'; text: string } | null) => void;
  /** Hands the chosen, not yet applied, backup path to the confirm modal. */
  onImportFileChosen: (path: string) => void;
}

export default function BackupSettings({
  status,
  onStatusChange,
  onImportFileChosen,
}: BackupSettingsProps) {
  // Opt-in: a true backup needs real paths to round-trip. Import expands `~/…` back to the running user's home.
  const [redactForSharing, setRedactForSharing] = useState(false);

  const handleExport = async () => {
    onStatusChange(null);
    try {
      const today = new Date().toISOString().slice(0, 10);
      const path = await saveDialog({
        title: 'Export ShibaTerm backup',
        defaultPath: `shibaterm-backup-${today}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!path) return; // user cancelled
      await invoke('export_settings_to_path', { path, redactForSharing });
      onStatusChange({ kind: 'ok', text: `Exported to ${path}` });
    } catch (e) {
      onStatusChange({ kind: 'err', text: `Export failed: ${formatError(e)}` });
    }
  };

  const handleImport = async () => {
    onStatusChange(null);
    try {
      const path = await openDialog({
        title: 'Import ShibaTerm backup',
        multiple: false,
        directory: false,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!path || typeof path !== 'string') return;
      onImportFileChosen(path);
    } catch (e) {
      onStatusChange({ kind: 'err', text: `Import failed: ${formatError(e)}` });
    }
  };

  return (
    <>
      <SectionHeader title="BACKUP" />
      <Helper tight>
        Export your settings and project/session database as a single JSON file. Use it to migrate
        to a new machine or attach to a bug report.
      </Helper>
      <label className={styles.checkboxLabel}>
        <input
          type="checkbox"
          checked={redactForSharing}
          onChange={(e) => setRedactForSharing(e.target.checked)}
        />
        Redact home paths and secrets (recommended for sharing)
      </label>
      <Helper tight>
        Redaction replaces home directories with <code>~</code> and blanks values matching common
        API-key, token, and password shapes. Shape matching is not exhaustive — read the file before
        sharing it.
      </Helper>
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={`${styles.segButton} ${styles.grow}`}
          onClick={() => void handleExport()}
        >
          Export…
        </button>
        <button
          type="button"
          className={`${styles.segButton} ${styles.grow}`}
          onClick={() => void handleImport()}
        >
          Import…
        </button>
      </div>
      {status && (
        <div className={styles.backupStatus} data-kind={status.kind} role="status">
          {status.text}
        </div>
      )}
    </>
  );
}
