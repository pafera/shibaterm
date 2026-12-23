import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { useDomainStore } from '../stores/domain';
import { AppearanceConfig, ImportSummary, NotificationsConfig } from '../types';
import { notifyError } from '../lib/notifications';
import type { ShortcutOverrides } from '../lib/keybindings';
import {
  SETTINGS_SECTIONS,
  settingsAnchorId,
  settingsFooterNote,
  type SettingsSectionId,
} from '../lib/settingsSections';
import { useRestoreFocus } from '../hooks/useRestoreFocus';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useModalDismiss } from '../hooks/useModalDismiss';
import ImportConfirmModal from './ImportConfirmModal';
import KeybindingsSettings from './KeybindingsSettings';
import AdvancedSettings from './settings/AdvancedSettings';
import AppearanceSettings from './settings/AppearanceSettings';
import BackupSettings from './settings/BackupSettings';
import DiagnosticsSettings from './settings/DiagnosticsSettings';
import IntegrationsSettings from './settings/IntegrationsSettings';
import NotificationSettings from './settings/NotificationSettings';
import PrivacySettings from './settings/PrivacySettings';
import SecuritySettings from './settings/SecuritySettings';
import DormancySettings from './settings/DormancySettings';
import StorageSettings from './settings/StorageSettings';
import PricingSettings from './settings/PricingSettings';
import BillingSettings from './settings/BillingSettings';
import BudgetSettings from './settings/BudgetSettings';
import ThemeSettings from './settings/ThemeSettings';
import UiColorSettings from './settings/UiColorSettings';
import { SectionHeader } from './settings/controls';
import styles from './SettingsPanel.module.css';

interface Props {
  onClose: () => void;
  /** Section to scroll to on open. The palette and the Help menu deep-link. */
  initialSection?: SettingsSectionId;
  /**
   * Called after a successful import: the parent (App.tsx) re-runs its
   * initial data-load effect to refetch projects/favourites/sessions and
   * swap in the imported config slices.
   */
  onImportApplied?: (summary: ImportSummary) => void;
}

/**
 * The settings drawer. Composition only: each section owns its controls;
 * this owns the store wiring, save-or-discard, and the import handoff.
 *
 * Escape reverts to the values the drawer opened with; Done saves — the
 * footer states which, since a revert nobody knows about is no revert.
 * Revert only covers what stays in memory (appearance, theme, UI colours,
 * notifications, shortcuts — written on close). Backup, Storage, Pricing,
 * Billing, Budgets, Privacy and Automation write through on every change
 * since they trigger actions already taken (a file exported, rows purged).
 * That split is `REVERTIBLE_SECTIONS`.
 */
export default function SettingsPanel({ onClose, initialSection, onImportApplied }: Props) {
  const {
    appearance,
    setAppearance,
    notifications,
    setNotifications,
    notificationPermission,
    setNotificationPermission,
    // Read here so `handleClose` persists it; KeybindingsSettings owns every
    // write. Chord edits apply live and reach disk when the panel closes,
    // matching appearance/notifications.
    shortcuts,
    setShortcuts,
  } = useDomainStore(
    useShallow((s) => ({
      appearance: s.appearance,
      setAppearance: s.setAppearance,
      notifications: s.notifications,
      setNotifications: s.setNotifications,
      notificationPermission: s.notificationPermission,
      setNotificationPermission: s.setNotificationPermission,
      shortcuts: s.shortcuts,
      setShortcuts: s.setShortcuts,
    })),
  );
  const dialogRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useRestoreFocus();
  useFocusTrap(dialogRef);

  /**
   * The values the drawer opened with, for Escape-to-revert.
   *
   * A ref with a lazy initialiser, captured at *mount*: `useState(appearance)`
   * re-evaluates every render, and a `useEffect` snapshot runs after first
   * paint — late enough for a fast first edit to be captured as baseline.
   */
  const openedWith = useRef<{
    appearance: AppearanceConfig;
    notifications: NotificationsConfig;
    shortcuts: ShortcutOverrides;
  } | null>(null);
  if (openedWith.current === null) {
    openedWith.current = { appearance, notifications, shortcuts };
  }

  const [backupStatus, setBackupStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [pendingImportPath, setPendingImportPath] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(
    initialSection ?? SETTINGS_SECTIONS[0].id,
  );

  // Backup/Storage/Cost/Automation write through immediately and own their
  // own state, so the panel can't tell from its own props whether one of
  // them already wrote something this session. Any interaction inside their
  // wrapping `<section>` is close enough: it only feeds a reminder, not a
  // decision that acts on data.
  const [immediateSectionTouched, setImmediateSectionTouched] = useState(false);
  const markImmediateSectionTouched = useCallback(() => setImmediateSectionTouched(true), []);

  const patchAppearance = useCallback(
    (patch: Partial<AppearanceConfig>) => setAppearance({ ...appearance, ...patch }),
    [appearance, setAppearance],
  );
  const patchNotifications = useCallback(
    (patch: Partial<NotificationsConfig>) => setNotifications({ ...notifications, ...patch }),
    [notifications, setNotifications],
  );

  const scrollToSection = useCallback((id: SettingsSectionId) => {
    setActiveSection(id);
    document
      .getElementById(settingsAnchorId(id))
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }, []);

  // Deep-link on open. One effect run, not dependent on `initialSection`:
  // a prop change mid-life would fight the user's own scrolling.
  useEffect(() => {
    if (initialSection === undefined) return;
    document.getElementById(settingsAnchorId(initialSection))?.scrollIntoView({ block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleClose = useCallback(async () => {
    try {
      await invoke('save_appearance', { appearance });
      await invoke('save_notifications', { notifications });
      await invoke('save_shortcuts', { shortcuts });
    } catch (e) {
      notifyError('Failed to save settings', e);
      return;
    }
    onClose();
  }, [appearance, notifications, shortcuts, onClose]);

  /**
   * Put the store back to the drawer's opening values and leave without
   * saving. Nothing is written: the on-disk config still holds the opening
   * values since every reachable section saves only on close, which is
   * skipped.
   */
  const handleDiscard = useCallback(() => {
    const opened = openedWith.current;
    if (opened) {
      setAppearance(opened.appearance);
      setNotifications(opened.notifications);
      setShortcuts(opened.shortcuts);
    }
    onClose();
  }, [setAppearance, setNotifications, setShortcuts, onClose]);

  // Escape *discards*, unlike the scrim and Done. Disabled while the import
  // confirmation is up so that modal answers its own Escape.
  useModalDismiss(handleDiscard, pendingImportPath === null);

  const dirty = useMemo(() => {
    const opened = openedWith.current;
    if (!opened) return false;
    return (
      opened.appearance !== appearance ||
      opened.notifications !== notifications ||
      opened.shortcuts !== shortcuts
    );
  }, [appearance, notifications, shortcuts]);

  return (
    <>
      {/* `aria-hidden`: a decorative click-catcher, not a control. Saves,
          like Done — Escape is the deliberate keystroke that discards. */}
      <div className={styles.scrim} onClick={() => void handleClose()} aria-hidden="true" />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className={styles.drawer}
      >
        <div className={styles.header}>
          <span className={styles.headerTitle}>⚙ Settings</span>
          <button
            type="button"
            className={styles.headerClose}
            onClick={() => void handleClose()}
            aria-label="Close settings"
          >
            ×
          </button>
        </div>

        {/* Nav rail so a dozen sections have a map and a link target — e.g.
            the palette's "Open settings" row. */}
        <nav className={styles.rail} aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((section) => (
            <button
              key={section.id}
              type="button"
              className={styles.railItem}
              aria-current={section.id === activeSection ? 'true' : undefined}
              onClick={() => scrollToSection(section.id)}
            >
              {section.label}
            </button>
          ))}
        </nav>

        <div className={styles.body} ref={bodyRef}>
          <section id={settingsAnchorId('appearance')}>
            <AppearanceSettings appearance={appearance} onChange={patchAppearance} />
          </section>

          <section id={settingsAnchorId('shortcuts')}>
            <SectionHeader title="SHORTCUTS" />
            <KeybindingsSettings />
          </section>

          <section id={settingsAnchorId('notifications')}>
            <NotificationSettings
              notifications={notifications}
              onChange={patchNotifications}
              permission={notificationPermission}
              onPermissionChange={setNotificationPermission}
            />
          </section>

          <section id={settingsAnchorId('theme')}>
            <ThemeSettings
              selected={appearance.ui_theme}
              onSelect={(ui_theme) => patchAppearance({ ui_theme })}
              terminalTheme={appearance.terminal_theme}
              onSelectTerminalTheme={(terminal_theme) => patchAppearance({ terminal_theme })}
            />
          </section>

          <section id={settingsAnchorId('colors')}>
            <UiColorSettings appearance={appearance} onChange={patchAppearance} />
          </section>

          {/* MCP server over the indexed history, and a read-only CLI over
              the same database. */}
          <section id={settingsAnchorId('integrations')}>
            <IntegrationsSettings />
          </section>

          <section id={settingsAnchorId('diagnostics')}>
            <DiagnosticsSettings />
          </section>

          <section
            id={settingsAnchorId('backup')}
            onClickCapture={markImmediateSectionTouched}
            onChangeCapture={markImmediateSectionTouched}
          >
            <BackupSettings
              status={backupStatus}
              onStatusChange={setBackupStatus}
              onImportFileChosen={setPendingImportPath}
            />
          </section>

          {/* Above Storage: "is this recorded?" precedes "how much is there?". */}
          <section id={settingsAnchorId('privacy')}>
            <PrivacySettings />
          </section>

          {/* Beside Privacy: what the app may do outside a pane, and the
              posture a restored backup can loosen silently. */}
          <section
            id={settingsAnchorId('security')}
            onClickCapture={markImmediateSectionTouched}
            onChangeCapture={markImmediateSectionTouched}
          >
            <SecuritySettings />
          </section>

          {/* Beside Privacy: both answer "what does the app do on its own?". */}
          <section
            id={settingsAnchorId('dormancy')}
            onClickCapture={markImmediateSectionTouched}
            onChangeCapture={markImmediateSectionTouched}
          >
            <DormancySettings />
          </section>

          {/* One Cost section: Billing (what a dollar means), Pricing (rates)
              and Budgets (ceilings) are read together, in that order — a
              ceiling only means something once mode and rates are settled. */}
          <section
            id={settingsAnchorId('cost')}
            onClickCapture={markImmediateSectionTouched}
            onChangeCapture={markImmediateSectionTouched}
          >
            <BillingSettings />
            {/* Renders nothing when every model in use is priced (the normal
                state), so it sits between Billing and Budgets rather than
                first, where an empty section would gap the list most of the
                time. */}
            <PricingSettings />
            <BudgetSettings />
          </section>

          {/* After Backup: exporting is the thing to do before deleting
              history. */}
          <section
            id={settingsAnchorId('storage')}
            onClickCapture={markImmediateSectionTouched}
            onChangeCapture={markImmediateSectionTouched}
          >
            <StorageSettings />
          </section>

          {/* Last: the section a user reaches for when the others didn't
              cover it, and a custom tool declaration is the one setting here
              that can produce a session that won't start. */}
          <section id={settingsAnchorId('advanced')}>
            <AdvancedSettings />
          </section>

          <div className={styles.bodyTail} />
        </div>

        <div className={styles.footer}>
          <span className={styles.footerNote}>
            {settingsFooterNote(dirty, immediateSectionTouched)}
          </span>
          <span className={styles.footerActions}>
            {dirty && (
              <button type="button" className={styles.footerDiscard} onClick={handleDiscard}>
                Discard
              </button>
            )}
            <button type="button" className={styles.footerClose} onClick={() => void handleClose()}>
              Done
            </button>
          </span>
        </div>
      </div>

      {pendingImportPath !== null && (
        <ImportConfirmModal
          key={pendingImportPath}
          path={pendingImportPath}
          onClose={() => setPendingImportPath(null)}
          onApplied={(summary) => {
            setPendingImportPath(null);
            setBackupStatus({
              kind: 'ok',
              text: `Imported (${summary.mode_used}): ${summary.projects_added} projects, ${summary.sessions_added} sessions, ${summary.favorites_added} favorites, ${summary.supporting_terminals_added} terminals.`,
            });
            onImportApplied?.(summary);
          }}
        />
      )}
    </>
  );
}
