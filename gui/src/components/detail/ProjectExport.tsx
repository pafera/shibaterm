import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { BulkExportSummary } from '../../types';
import { notifyError } from '../../lib/notifications';
import styles from '../DetailPanel.module.css';

/**
 * Export every transcript this project produced in a window, as a folder of
 * Markdown files plus an index. Scoped to project + time range, not a session
 * picker — single-session export already lives in the transcript viewer.
 *
 * User picks a parent directory; the backend creates its own timestamped
 * subdirectory and writes only there, so no file path is composed here.
 */

/** Ranges offered, as a lower bound in days. `null` means no bound. */
const RANGES: { label: string; days: number | null }[] = [
  { label: '7d', days: 7 },
  { label: '30d', days: 30 },
  { label: 'All', days: null },
];

interface ProjectExportProps {
  projectId: number;
  projectName: string;
}

export default function ProjectExport({ projectId, projectName }: ProjectExportProps) {
  const [days, setDays] = useState<number | null>(30);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BulkExportSummary | null>(null);

  const runExport = useCallback(async () => {
    setBusy(true);
    setResult(null);
    try {
      const dir = await open({ directory: true, multiple: false });
      // A cancelled dialog returns null. Not an error, and not worth a banner.
      if (typeof dir !== 'string') return;
      // Computed at click time, not render, or a panel left open a day exports a stale window.
      const since =
        days === null ? null : new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
      setResult(
        await invoke<BulkExportSummary>('export_transcripts', {
          dir,
          projectId,
          tool: null,
          since,
          until: null,
        }),
      );
    } catch (err) {
      notifyError('Failed to export transcripts', err);
    } finally {
      setBusy(false);
    }
  }, [days, projectId]);

  return (
    <div className={styles.group} role="group" aria-label="Export">
      <div className={styles.groupLabel}>Export</div>
      <div
        className={styles.settingRowStatic}
        role="radiogroup"
        aria-label={`Transcript export range for ${projectName}`}
      >
        <span className={styles.settingLabel}>📁 Transcripts from</span>
        <span className={styles.segGroup}>
          {RANGES.map(({ label, days: value }) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={days === value}
              className={styles.segChoice}
              onClick={() => setDays(value)}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      <button
        type="button"
        className={styles.newSessionRow}
        onClick={() => void runExport()}
        disabled={busy}
        aria-label={`Export transcripts for ${projectName}`}
      >
        <span className={styles.newSessionPlus}>↓</span>
        <span className={styles.newSessionLabel}>
          {busy ? 'Exporting…' : 'Export to a folder…'}
        </span>
      </button>
      {result !== null && (
        // Shows path (backend named the subdirectory) and counts (gaps must be stated, not inferred).
        <div className={styles.settingHint}>
          {result.exported} transcript{result.exported === 1 ? '' : 's'} → {result.path}
          {result.skipped > 0 &&
            ` · ${result.skipped} session${
              result.skipped === 1 ? '' : 's'
            } had no stored transcript`}
          {result.truncated && ' · stopped at the export limit'}
        </div>
      )}
    </div>
  );
}
