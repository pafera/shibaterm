import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import type { ConfigMergeReport, ImportFileInfo, ImportSummary, StorageStats } from '../types';
import { formatError } from '../lib/errors';
import styles from './Modal.module.css';
import { formatDateTime } from '../lib/intl';

interface Props {
  path: string;
  onClose: () => void;
  onApplied: (summary: ImportSummary) => void;
}

type Mode = 'merge' | 'replace';

/** Directories listed in full before the list collapses to a "+N more" line. */
const PATHS_SHOWN = 8;

/**
 * How long the Replace button stays disabled after the first click arms it.
 * Long enough that a double-click's second click lands on a disabled button
 * rather than firing the destructive import the first click was only arming.
 */
const REPLACE_ARM_DELAY_MS = 1000;

/**
 * Two-stage confirm modal for `import_settings_from_path`. The host reads the
 * file and reports its counts; then on Confirm: merge fires the IPC immediately (additive,
 * low blast radius); replace requires a second click, since it truncates
 * every user-data table before bulk-inserting.
 *
 * The double-confirm is in-modal, not a native OS dialog, so counts/radio/
 * warning stay visible while the user weighs it — and to keep the keyboard
 * focus trap Esc-to-close depends on.
 */
export default function ImportConfirmModal({ path, onClose, onApplied }: Props) {
  const [mode, setMode] = useState<Mode>('merge');
  const [confirmingReplace, setConfirmingReplace] = useState(false);
  const [replaceArmReady, setReplaceArmReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set after a Replace import that wrote a pre-import snapshot, so the modal
  // can offer to undo it before closing.
  const [applied, setApplied] = useState<ImportSummary | null>(null);
  const armTimer = useRef<number | undefined>(undefined);
  const dialogRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);

  // Tagged with their path, so an answer for a previous file is never shown.
  const [loaded, setLoaded] = useState<{
    path: string;
    info?: ImportFileInfo;
    error?: string;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    invoke<ImportFileInfo>('inspect_import_file', { path })
      .then((info) => {
        if (!cancelled) setLoaded({ path, info });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoaded({ path, error: formatError(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  const info = loaded?.path === path ? loaded.info : undefined;
  const sha256 = info?.sha256;
  const loadError = loaded?.path === path ? loaded.error : undefined;

  // Directories this envelope would import, resolved by the same backend
  // function that gates the import, so a rejection surfaces now rather than
  // after a destructive replace is committed.
  const [pathCheck, setPathCheck] = useState<{
    path: string;
    paths?: string[];
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (sha256 === undefined) return;
    let cancelled = false;
    invoke<string[]>('inspect_import_paths_from_path', { path, sha256 })
      .then((paths) => {
        if (!cancelled) setPathCheck({ path, paths });
      })
      .catch((e: unknown) => {
        if (!cancelled) setPathCheck({ path, error: formatError(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, sha256]);
  const paths = pathCheck?.path === path ? (pathCheck.paths ?? null) : null;
  const pathError = pathCheck?.path === path ? (pathCheck.error ?? null) : null;

  // What the envelope's settings would do to the local config, answered by
  // the same merge the import runs. Config changes were invisible here while
  // both modes overwrote config.toml wholesale, which is how a backup could
  // redefine a tool's launch command under a modal promising additive.
  const [config, setConfig] = useState<{ path: string; report: ConfigMergeReport } | null>(null);
  const configReport = config?.path === path ? config.report : null;
  // The local install's own counts, so the erase warning names what a Replace
  // will erase here — not what the backup file happens to hold.
  const [localCounts, setLocalCounts] = useState<{ projects: number; sessions: number } | null>(
    null,
  );
  useEffect(() => {
    if (sha256 === undefined) return;
    let cancelled = false;
    // Mode-aware: Merge and Replace take different settings, so the preview is
    // re-fetched when the radio changes rather than describing a merge the
    // Replace button would not perform.
    invoke<ConfigMergeReport>('inspect_import_config_from_path', { path, mode, sha256 })
      .then((report) => {
        if (!cancelled) setConfig({ path, report });
      })
      // A settings preview is an aid, not a gate: the paths check above is
      // what refuses a bad envelope, and failing to summarize config must
      // not block an import the backend will accept.
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [path, mode, sha256]);

  // Read the live install's counts for the erase warning. A missing answer
  // just drops the numbers — the warning still stands without them.
  useEffect(() => {
    let cancelled = false;
    invoke<StorageStats>('get_storage_stats')
      .then((stats) => {
        if (cancelled || !stats || typeof stats.project_count !== 'number') return;
        setLocalCounts({ projects: stats.project_count, sessions: stats.session_count });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Clear the arming timer if the modal closes mid-arm.
  useEffect(() => () => window.clearTimeout(armTimer.current), []);

  // Disabled while writing — a half-applied replace is not a state Escape
  // should leave the user in. Opens over the settings drawer;
  // `useModalDismiss`'s stack closes the innermost of the two.
  useModalDismiss(onClose, !busy);

  const handleConfirm = async () => {
    if (mode === 'replace' && !confirmingReplace) {
      setConfirmingReplace(true);
      setReplaceArmReady(false);
      window.clearTimeout(armTimer.current);
      armTimer.current = window.setTimeout(() => setReplaceArmReady(true), REPLACE_ARM_DELAY_MS);
      return;
    }
    // The second click must be a deliberate one, not the tail of a double-click.
    if (mode === 'replace' && !replaceArmReady) return;
    setBusy(true);
    setError(null);
    try {
      const summary = await invoke<ImportSummary>('import_settings_from_path', { path, mode, sha256 });
      // A Replace wrote a snapshot of the local install; keep the modal open to
      // offer restoring it rather than closing on the user.
      if (mode === 'replace' && summary.pre_import_backup) {
        setApplied(summary);
        setBusy(false);
        return;
      }
      onApplied(summary);
    } catch (e) {
      setError(formatError(e));
      setBusy(false);
    }
  };

  // Restore the snapshot a Replace wrote, so a mistaken replace is one click
  // back rather than a lost install.
  const handleRestorePrevious = async (backup: string) => {
    setBusy(true);
    setError(null);
    try {
      const summary = await invoke<ImportSummary>('import_settings_from_path', {
        path: backup,
        mode: 'replace',
      });
      onApplied(summary);
    } catch (e) {
      setError(formatError(e));
      setBusy(false);
    }
  };

  const exportedAt = info?.exported_at
    ? formatDateTime(new Date(info.exported_at))
    : 'unknown';

  return (
    <>
      {/* `aria-hidden`: a decorative click-catcher, not a control. Escape is
          the keyboard equivalent. */}
      <div className={styles.backdrop} onClick={busy ? undefined : onClose} aria-hidden="true" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Import backup"
        className={styles.importPanel}
      >
        <div className={styles.anchoredHeaderSplit}>
          <span className={styles.anchoredTitle}>Import Backup</span>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={styles.headerClose}
            aria-label="Close import dialog"
          >
            ×
          </button>
        </div>

        <div className={styles.importBody}>
          {loadError !== undefined && pathError === null && (
            <div className={styles.errorMedium}>Could not load this backup: {loadError}</div>
          )}
          {pathError && (
            <div className={styles.errorSmall}>
              This backup names a directory ShibaTerm will not import: {pathError}
            </div>
          )}
          {info && (
            <>
              <div className={styles.importMeta}>
                Exported {exportedAt} · envelope v{info.shibaterm_export_version} · schema v
                {info.schema_version}
              </div>
              <div className={styles.counts}>
                <span>Projects</span>
                <span>{info.projects}</span>
                <span>Favorites</span>
                <span>{info.favorites}</span>
                <span>Sessions</span>
                <span>{info.sessions}</span>
                <span>Supporting terminals</span>
                <span>{info.terminals}</span>
              </div>

              {paths !== null && paths.length > 0 && (
                <div className={styles.importPaths}>
                  <div className={styles.importPathsLabel}>
                    Sessions in these directories become resumable, and resuming one launches its AI
                    tool there:
                  </div>
                  <ul className={styles.importPathList}>
                    {paths.slice(0, PATHS_SHOWN).map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                  {paths.length > PATHS_SHOWN && (
                    <div className={styles.importPathsLabel}>
                      +{paths.length - PATHS_SHOWN} more
                    </div>
                  )}
                </div>
              )}

              <div className={styles.modeChoices}>
                <label className={styles.modeLabel}>
                  <input
                    type="radio"
                    name="import-mode"
                    checked={mode === 'merge'}
                    onChange={() => {
                      setMode('merge');
                      setConfirmingReplace(false);
                      setReplaceArmReady(false);
                      window.clearTimeout(armTimer.current);
                    }}
                    disabled={busy}
                  />
                  <span>
                    <strong>Merge</strong>
                    <span className={styles.modeHint}>
                      Add missing projects/sessions and settings the backup adds; keep every
                      existing row and setting untouched.
                    </span>
                  </span>
                </label>
                <label className={styles.modeLabel}>
                  <input
                    type="radio"
                    name="import-mode"
                    checked={mode === 'replace'}
                    onChange={() => {
                      setMode('replace');
                      setReplaceArmReady(false);
                      window.clearTimeout(armTimer.current);
                    }}
                    disabled={busy}
                  />
                  <span>
                    <strong className={styles.destructive}>Replace (destructive)</strong>
                    <span className={styles.modeHint}>
                      Wipe all current data and replace every setting, then restore from the backup.
                    </span>
                  </span>
                </label>
              </div>

              {configReport && configReport.added.length > 0 && (
                <div className={styles.importPaths}>
                  <div className={styles.importPathsLabel}>
                    {mode === 'merge'
                      ? 'Settings this backup adds:'
                      : 'Settings this backup brings (Replace also overwrites the rest):'}
                  </div>
                  <ul className={styles.importPathList}>
                    {configReport.added.slice(0, PATHS_SHOWN).map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  {configReport.added.length > PATHS_SHOWN && (
                    <div className={styles.importPathsLabel}>
                      +{configReport.added.length - PATHS_SHOWN} more
                    </div>
                  )}
                </div>
              )}

              {/* Every declared tool is a program this app will spawn, so the
                  warning is not limited to id collisions: a *new* tool id is
                  what Merge takes without asking. Shows exe + argv (not just
                  id), via `describe_spec` in the backend. */}
              {configReport && configReport.tools_declared.length > 0 && (
                <div className={styles.destructiveWarning}>
                  This backup declares {configReport.tools_declared.length === 1 ? 'a' : ''} launch
                  command{configReport.tools_declared.length === 1 ? '' : 's'}:{' '}
                  {configReport.tools_declared.join(', ')}. Resuming a session of{' '}
                  {configReport.tools_declared.length === 1 ? 'that tool' : 'those tools'} runs the
                  named program.
                  {configReport.tool_conflicts.length > 0 && (
                    <>
                      {' '}
                      It also redefines how {configReport.tool_conflicts.join(', ')}{' '}
                      {configReport.tool_conflicts.length === 1 ? 'is' : 'are'} launched. Merge
                      keeps your definition; <strong>Replace takes the backup&apos;s</strong>.
                    </>
                  )}
                </div>
              )}

              {/* Distinct from tool_conflicts: a built-in id is never taken by
                  either mode, so this is what was skipped, not a choice
                  between mode outcomes. */}
              {configReport && configReport.skipped_builtin_overrides.length > 0 && (
                <div className={styles.destructiveWarning}>
                  This backup tries to redefine{' '}
                  {configReport.skipped_builtin_overrides.length === 1
                    ? 'a built-in tool'
                    : 'built-in tools'}
                  : {configReport.skipped_builtin_overrides.join(', ')}. ShibaTerm ignores that in
                  both Merge and Replace and keeps the built-in definition.
                </div>
              )}

              {/* The security reading of the diff: every setting this import
                  would loosen. Its own warning, because it is the one a
                  restored backup can change silently. */}
              {configReport && configReport.loosened.length > 0 && (
                <div className={styles.destructiveWarning}>
                  This backup {mode === 'replace' ? 'would loosen' : 'adds'} the following, which
                  widens what ShibaTerm may do outside a pane:
                  <ul className={styles.importPathList}>
                    {configReport.loosened.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  {mode === 'replace' &&
                    'A Replace keeps your local OSC 52 and file-link permissions, but the backup still wanted them loosened.'}
                </div>
              )}

              {/* A Replace wrote a snapshot of the local install; name it so
                  the user can restore it from the footer. */}
              {applied && applied.pre_import_backup && (
                <div className={styles.importPaths}>
                  <div className={styles.importPathsLabel}>
                    Before replacing, ShibaTerm saved your previous install to:
                  </div>
                  <ul className={styles.importPathList}>
                    <li>{applied.pre_import_backup}</li>
                  </ul>
                </div>
              )}

              {mode === 'replace' && confirmingReplace && (
                <div className={styles.destructiveWarning}>
                  This erases everything in your local install
                  {localCounts
                    ? ` (${localCounts.projects} projects, ${localCounts.sessions} sessions)`
                    : ''}
                  , including favorites and supporting terminals, and restores this backup (
                  {info.projects} projects, {info.sessions} sessions, {info.favorites}{' '}
                  favorites, {info.terminals} supporting terminals). Click
                  <strong> Erase &amp; Restore</strong> again to proceed.
                </div>
              )}

              {error && <div className={styles.errorSmall}>{error}</div>}
            </>
          )}
        </div>

        <div className={styles.anchoredFooter} data-busy={busy || undefined}>
          {applied ? (
            <>
              <button
                type="button"
                onClick={() => {
                  if (applied.pre_import_backup)
                    void handleRestorePrevious(applied.pre_import_backup);
                }}
                className={styles.smallButton}
                disabled={busy}
              >
                {busy ? 'Restoring…' : 'Restore previous'}
              </button>
              <button
                type="button"
                onClick={onClose}
                className={styles.primarySmallButton}
                disabled={busy}
              >
                Done
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className={styles.smallButton}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleConfirm();
                }}
                className={mode === 'replace' ? styles.dangerButton : styles.primarySmallButton}
                disabled={
                  !info ||
                  busy ||
                  paths === null ||
                  (mode === 'replace' && confirmingReplace && !replaceArmReady)
                }
              >
                {busy
                  ? 'Importing…'
                  : mode === 'replace'
                    ? confirmingReplace
                      ? 'Erase & Restore'
                      : 'Replace…'
                    : 'Merge'}
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
