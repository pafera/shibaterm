import { useCallback, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useShallow } from 'zustand/shallow';
import { NotificationMode, Project, Tool } from '../../types';
import type { BudgetsConfig } from '../../types';
import { describeAutoAccept } from '../../lib/autoAccept';
import { useDomainStore } from '../../stores/domain';
import { useRovingTabIndex } from '../../hooks/useRovingTabIndex';
import { formatError } from '../../lib/errors';
import { formatUsd } from '../../lib/tokens';
import { onSubmitKey } from '../../lib/imeSubmit';
import styles from '../DetailPanel.module.css';

interface ProjectSettingsProps {
  project: Project;
  /** Tool whose flag the hint names, or null for a project that has only run shells. */
  capableTool: Tool | null;
  onToggleAutoAccept: (project: Project) => void;
  /** `null` clears the override so the project follows the global setting. */
  onSetTranscripts: (enabled: boolean | null) => void;
  /** `[transcripts] enabled` — what "Default" resolves to right now. */
  transcriptsDefault: boolean;
  /** `null` clears the override so the project follows `[notifications]`. */
  onSetNotifications: (mode: NotificationMode | null) => void;
  /** What "Default" resolves to right now, for the hint under the choices. */
  notificationsDefault: string;
}

// Tri-state, not a switch: "inherit" must stay distinguishable from explicit
// "on", or turning recording off globally leaves once-toggled projects silently still recording.
const TRANSCRIPT_CHOICES: { label: string; value: boolean | null }[] = [
  { label: 'Default', value: null },
  { label: 'On', value: true },
  { label: 'Off', value: false },
];

// Four-way, not a tri-state: global settings pick which event *kinds* are
// wanted, a project needs to say how much this *directory* may interrupt — not expressible as on/off.
const NOTIFICATION_CHOICES: { label: string; value: NotificationMode | null }[] = [
  { label: 'Default', value: null },
  { label: 'All', value: 'all' },
  { label: 'Finish', value: 'finish-only' },
  { label: 'Mute', value: 'mute' },
];

export default function ProjectSettings({
  project,
  capableTool,
  onToggleAutoAccept,
  onSetTranscripts,
  transcriptsDefault,
  onSetNotifications,
  notificationsDefault,
}: ProjectSettingsProps) {
  const recording = project.transcripts_enabled ?? transcriptsDefault;
  // A radiogroup is one tab stop, not one per choice: without a roving
  // tabindex, Tab walks every option of every segmented control on the way
  // through the panel. Arrows move within the group.
  const transcriptRoving = useRovingTabIndex(TRANSCRIPT_CHOICES.length, 'grid');
  const notificationRoving = useRovingTabIndex(NOTIFICATION_CHOICES.length, 'grid');
  return (
    <div className={styles.group} role="group" aria-label="Settings">
      <div className={styles.groupLabel}>Settings</div>
      <button
        type="button"
        className={styles.settingRow}
        onClick={() => onToggleAutoAccept(project)}
        role="switch"
        aria-checked={project.auto_accept}
        aria-label={`Auto Accept for ${project.name}`}
      >
        <span className={styles.settingLabel}>⚡ Auto Accept</span>
        {/* Appearance driven entirely by `aria-checked` on the row, so accessible and visible state can't drift. */}
        <span className={styles.pill}>
          <span className={styles.pillKnob} />
        </span>
      </button>
      {/* Name the flag that will be injected. */}
      <div className={styles.settingHint}>{describeAutoAccept(capableTool)}</div>

      <div
        className={styles.settingRowStatic}
        role="radiogroup"
        aria-label={`Record transcripts for ${project.name}`}
      >
        <span className={styles.settingLabel}>📝 Record transcripts</span>
        <span className={styles.segGroup}>
          {TRANSCRIPT_CHOICES.map(({ label, value }, index) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={project.transcripts_enabled === value}
              className={styles.segChoice}
              onClick={() => onSetTranscripts(value)}
              {...transcriptRoving.itemProps(index)}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      {/* Recording is on by default; nothing else in the UI says raw terminal output is written to disk. */}
      <div className={styles.settingHint}>
        {recording
          ? 'Terminal output from this project’s sessions is saved so it can be searched, viewed, and exported. It is raw output — anything typed or pasted into the terminal is in it.'
          : 'Sessions in this project run without their terminal output being saved. Transcripts already on disk are kept.'}{' '}
        Applies to sessions started from now on.
      </div>

      <div
        className={styles.settingRowStatic}
        role="radiogroup"
        aria-label={`Notifications for ${project.name}`}
      >
        <span className={styles.settingLabel}>🔔 Notifications</span>
        <span className={styles.segGroup}>
          {NOTIFICATION_CHOICES.map(({ label, value }, index) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={project.notifications_mode === value}
              className={styles.segChoice}
              onClick={() => onSetNotifications(value)}
              {...notificationRoving.itemProps(index)}
            >
              {label}
            </button>
          ))}
        </span>
      </div>
      {/* "Finish" alone doesn't distinguish from the global `notify_on_finish` toggle, so spell it out. */}
      <div className={styles.settingHint}>
        {project.notifications_mode === 'mute'
          ? 'No notifications from this project, whatever the global settings say.'
          : project.notifications_mode === 'finish-only'
            ? 'Only “session finished” from this project — waiting-for-input prompts stay silent.'
            : project.notifications_mode === 'all'
              ? 'Both finished and waiting-for-input, even if one of them is turned off globally.'
              : `Follows your global notification settings (${notificationsDefault}).`}{' '}
        Applies immediately, including to sessions already running.
      </div>

      <ProjectBudgetRow project={project} />
    </div>
  );
}

/**
 * Per-project monthly budget override, keyed by the project's absolute path. Blank clears the
 * override so the project follows the global `monthly_usd`.
 *
 * The set of possible keys in `budgets.projects` includes `~`-prefixed paths
 * left over from hand-editing config.toml; we display and write the exact
 * `project.path` the app already resolved for this row, and leave any
 * tilde-prefixed alias in place — removing it silently would drop a limit
 * the user explicitly set.
 */
function ProjectBudgetRow({ project }: { project: Project }) {
  const { budgets, setBudgets } = useDomainStore(
    useShallow((s) => ({ budgets: s.budgets, setBudgets: s.setBudgets })),
  );
  const stored = budgets.projects[project.path];
  const globalMonthly = budgets.monthly_usd;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = useCallback(
    async (next: BudgetsConfig) => {
      const previous = budgets;
      setBudgets(next);
      setError(null);
      try {
        await invoke('save_budgets', { budgets: next });
      } catch (e) {
        setError(formatError(e));
        setBudgets(previous);
      }
    },
    [budgets, setBudgets],
  );

  const commit = useCallback(() => {
    if (draft === null) return;
    const trimmed = draft.trim();
    setDraft(null);
    if (trimmed === '') {
      if (!(project.path in budgets.projects)) return;
      const nextProjects = { ...budgets.projects };
      delete nextProjects[project.path];
      void save({ ...budgets, projects: nextProjects });
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setError(
        'A budget must be a number of dollars greater than zero. Clear the field to switch it off.',
      );
      return;
    }
    void save({ ...budgets, projects: { ...budgets.projects, [project.path]: parsed } });
  }, [draft, budgets, project.path, save]);

  const value = draft ?? (stored !== undefined ? String(stored) : '');
  const placeholder =
    globalMonthly !== null && globalMonthly > 0 ? `default (${formatUsd(globalMonthly)})` : 'off';

  return (
    <div
      className={styles.settingRowStatic}
      role="group"
      aria-label={`Monthly budget for ${project.name}`}
    >
      <span className={styles.settingLabel}>💵 Monthly budget</span>
      <input
        className={styles.settingInput}
        inputMode="decimal"
        placeholder={placeholder}
        aria-label={`Monthly budget for ${project.name} (USD)`}
        value={value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => onSubmitKey(e, commit)}
      />
      <div className={styles.settingHint}>
        {stored !== undefined
          ? `A soft ceiling of ${formatUsd(stored)} for this project — one notification when its estimated spend crosses it in the current calendar month. Clear the field to follow the global ceiling${
              globalMonthly !== null && globalMonthly > 0 ? ` (${formatUsd(globalMonthly)})` : ''
            }.`
          : globalMonthly !== null && globalMonthly > 0
            ? `Follows the global monthly ceiling (${formatUsd(globalMonthly)}). Enter a smaller number to override it for this project.`
            : 'No monthly ceiling. Enter a number to set one, in USD.'}
      </div>
      {error !== null && (
        <div className={styles.settingHint} role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
