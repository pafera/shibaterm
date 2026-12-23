import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import type { CompactSummary, PurgeSummary, StorageStats } from '../../types';
import { useDomainStore } from '../../stores/domain';
import { formatBytes, historySpanLabel, purgeSummaryLabel } from '../../lib/storage';
import { formatError } from '../../lib/errors';
import { ledgerCsvFilename } from '../../lib/promptStats';
import { notifySaved } from '../../lib/notifications';
import { Helper, SectionHeader, SettingRow } from './controls';
import styles from '../SettingsPanel.module.css';
import { formatInteger } from '../../lib/intl';

// Fixed choices, not free-form: avoids a typo in an irreversible operation. Backend also refuses under a day.
const RETENTION_DAYS = [30, 90, 365] as const;
type RetentionDays = (typeof RETENTION_DAYS)[number];

type Stage =
  | { kind: 'idle' }
  // The preview has been fetched and is on screen; nothing has been deleted.
  | { kind: 'previewed'; days: RetentionDays; summary: PurgeSummary }
  // The user asked to delete and is being asked to confirm the same numbers.
  | { kind: 'confirming'; days: RetentionDays; summary: PurgeSummary }
  | { kind: 'working' }
  | { kind: 'done'; summary: PurgeSummary };

/**
 * Settings → Storage: disk usage, and the age-based purge.
 *
 * Deliberately preview → confirm → delete: unlike a single session delete
 * (parks in the undo trash), a purge is not undoable.
 */
export default function StorageSettings() {
  const retainDays = useDomainStore((s) => s.transcripts.retain_days);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [days, setDays] = useState<RetentionDays>(90);
  const [stage, setStage] = useState<Stage>({ kind: 'idle' });
  // Compaction folds old five-minute samples into hourly ones. Separate from
  // the purge stage: it removes no sessions and is not irreversible.
  const [compact, setCompact] = useState<{ working: boolean; result: CompactSummary | null }>({
    working: false,
    result: null,
  });

  const loadStats = useCallback(async () => {
    try {
      setStats(await invoke<StorageStats>('get_storage_stats'));
    } catch (e) {
      setError(formatError(e));
    }
  }, []);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  // Any window change invalidates the preview, or a stale count shows against the new confirmation.
  const selectDays = (next: RetentionDays) => {
    setDays(next);
    setStage({ kind: 'idle' });
  };

  const handlePreview = async () => {
    setError(null);
    try {
      const summary = await invoke<PurgeSummary>('preview_session_purge', {
        olderThanDays: days,
      });
      setStage({ kind: 'previewed', days, summary });
    } catch (e) {
      setError(formatError(e));
    }
  };

  const handlePurge = async (confirmed: Extract<Stage, { kind: 'confirming' }>) => {
    setError(null);
    setStage({ kind: 'working' });
    try {
      // From the confirmed stage, not `days`: must act on the number the user agreed to, not a later selection.
      const summary = await invoke<PurgeSummary>('purge_sessions_older_than', {
        olderThanDays: confirmed.days,
      });
      setStage({ kind: 'done', summary });
      await loadStats();
    } catch (e) {
      setError(formatError(e));
      setStage({ kind: 'idle' });
    }
  };

  const handleCompact = async () => {
    setError(null);
    setCompact({ working: true, result: null });
    try {
      const result = await invoke<CompactSummary>('compact_usage_samples', {
        olderThanDays: days,
      });
      setCompact({ working: false, result });
      await loadStats();
    } catch (e) {
      setError(formatError(e));
      setCompact({ working: false, result: null });
    }
  };

  // The ledger's own report: what each session's responses cost, priced. It
  // cannot name the prompt behind a response — nothing persisted links the
  // two — so it is a per-session cost table, not a per-prompt one.
  const [exportingLedger, setExportingLedger] = useState(false);
  const exportLedger = useCallback(async () => {
    setError(null);
    setExportingLedger(true);
    try {
      const target = await save({
        defaultPath: ledgerCsvFilename(new Date()),
        filters: [{ name: 'CSV', extensions: ['csv'] }],
      });
      if (target === null) return; // user cancelled
      notifySaved(await invoke<string>('export_prompt_stats_csv', { path: target }));
    } catch (e) {
      setError(formatError(e));
    } finally {
      setExportingLedger(false);
    }
  }, []);

  const span = stats ? historySpanLabel(stats, new Date()) : null;
  return (
    <>
      <SectionHeader title="STORAGE" />
      <Helper tight>
        Sessions and their transcripts are kept until you remove them. Nothing here is recoverable
        once deleted.
      </Helper>

      {stats === null ? (
        <Helper tight>{error ?? 'Reading disk usage…'}</Helper>
      ) : (
        <>
          <SettingRow label="Database">
            <span className={styles.storageValue}>{formatBytes(stats.database_bytes)}</span>
          </SettingRow>
          <SettingRow label="Transcripts">
            <span className={styles.storageValue}>
              {stats.transcript_count} · {formatBytes(stats.transcript_bytes)}
            </span>
          </SettingRow>
          <SettingRow label="Logs">
            <span className={styles.storageValue}>
              {stats.log_count} · {formatBytes(stats.log_bytes)}
            </span>
          </SettingRow>
          <SettingRow label="Sessions">
            <span className={styles.storageValue}>{stats.session_count}</span>
          </SettingRow>
          <SettingRow label="Projects">
            <span className={styles.storageValue}>{stats.project_count}</span>
          </SettingRow>
          <SettingRow label="Usage samples">
            <span className={styles.storageValue}>{formatInteger(stats.sample_count)}</span>
          </SettingRow>
          {/* The one table that grows with responses rather than sessions; the
              count is what shows it is being pruned along with its sessions. */}
          <SettingRow label="Response ledger">
            <span className={styles.storageValue}>{formatInteger(stats.response_usage_count)}</span>
          </SettingRow>
          <SettingRow label="Ledger export">
            <button
              type="button"
              className={styles.segButton}
              disabled={exportingLedger}
              onClick={() => void exportLedger()}
              title="Per-session response cost, priced — what the ledger can attribute"
            >
              {exportingLedger ? 'Exporting…' : 'Export CSV…'}
            </button>
          </SettingRow>
          {/* Stated because otherwise invisible: a project past the cap looks like it has no older sessions. */}
          <Helper tight>
            A project&rsquo;s history list shows its {formatInteger(stats.session_history_limit)}{' '}
            most recent sessions.
            {span ? ` ${span}` : ''}
          </Helper>
          {/* Stated, not editable here: stays in config.toml since a one-click toggle deleting history is what opt-in prevents. */}
          <Helper tight>
            {retainDays === null
              ? 'Transcripts are kept indefinitely. Set [transcripts] retain_days in config.toml to sweep older ones at every launch.'
              : `Transcripts untouched for ${retainDays} day${retainDays === 1 ? '' : 's'} are swept at launch ([transcripts] retain_days).`}
          </Helper>
        </>
      )}

      <SettingRow label="Delete sessions older than">
        <div className={styles.buttonRowTight} role="group" aria-label="Retention window">
          {RETENTION_DAYS.map((option) => (
            <button
              key={option}
              type="button"
              className={styles.segButton}
              aria-pressed={option === days}
              onClick={() => selectDays(option)}
            >
              {option}d
            </button>
          ))}
        </div>
      </SettingRow>

      {stage.kind === 'confirming' ? (
        <>
          <div className={styles.storageStatus} data-kind="err" role="alert">
            Permanently delete {purgeSummaryLabel(stage.summary)}? This cannot be undone.
          </div>
          <div className={styles.buttonRow}>
            <button
              type="button"
              className={`${styles.segButton} ${styles.grow}`}
              onClick={() =>
                setStage({ kind: 'previewed', days: stage.days, summary: stage.summary })
              }
            >
              Cancel
            </button>
            <button
              type="button"
              className={`${styles.segButton} ${styles.grow}`}
              onClick={() => void handlePurge(stage)}
            >
              Delete
            </button>
          </div>
        </>
      ) : (
        <div className={styles.buttonRow}>
          <button
            type="button"
            className={`${styles.segButton} ${styles.grow}`}
            disabled={stage.kind === 'working'}
            onClick={() => void handlePreview()}
          >
            Preview
          </button>
          <button
            type="button"
            className={`${styles.segButton} ${styles.grow}`}
            // Only reachable once the numbers it acts on are on screen.
            disabled={stage.kind !== 'previewed' || stage.summary.sessions === 0}
            onClick={() =>
              stage.kind === 'previewed' &&
              setStage({ kind: 'confirming', days: stage.days, summary: stage.summary })
            }
          >
            Delete…
          </button>
        </div>
      )}

      {stage.kind === 'previewed' && (
        <div className={styles.storageStatus} data-kind="ok" role="status">
          Older than {stage.days} days: {purgeSummaryLabel(stage.summary)}
        </div>
      )}
      {stage.kind === 'done' && (
        <div className={styles.storageStatus} data-kind="ok" role="status">
          Deleted {purgeSummaryLabel(stage.summary)}
        </div>
      )}
      {error !== null && stats !== null && (
        <div className={styles.storageStatus} data-kind="err" role="alert">
          {error}
        </div>
      )}

      <SectionHeader title="COMPACTION" />
      <Helper tight>
        Folds usage samples older than the window above into hourly buckets: the cost history is
        kept, at about a twelfth of the rows. Compaction removes no session, and a compacted history
        prices identically at the same rates.
      </Helper>
      <div className={styles.buttonRow}>
        <button
          type="button"
          className={`${styles.segButton} ${styles.grow}`}
          disabled={compact.working}
          onClick={() => void handleCompact()}
        >
          {compact.working ? 'Compacting…' : `Compact samples older than ${days} days`}
        </button>
      </div>
      {compact.result && (
        <div className={styles.storageStatus} data-kind="ok" role="status">
          Folded {formatInteger(compact.result.removed)} sample rows into hourly buckets —{' '}
          {formatInteger(compact.result.samples_after)} rows remain.
        </div>
      )}
    </>
  );
}
