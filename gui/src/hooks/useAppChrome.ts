import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { logRejection } from '../lib/diagnosticLog';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import {
  AppearanceConfig,
  InAppNotification,
  NotificationsConfig,
  SidebarConfig,
  TabId,
  TranscriptsConfig,
  DormancyConfig,
  UpdatesConfig,
  SessionDiscoveryConfig,
  TerminalsConfig,
  BudgetsConfig,
  BillingConfig,
  DEFAULT_BILLING,
  DEFAULT_TERMINAL_PERMISSIONS,
  TerminalPermissionsConfig,
} from '../types';
import { SHORTCUT_ACTIONS } from '../lib/keybindings';
import type { ShortcutActionId, ShortcutOverrides } from '../lib/keybindings';
import { sessionIdForTab } from '../lib/selection';
import type { ShortcutRunner } from './useGlobalShortcuts';
import { applyAppearanceTheme } from '../uiTheme';
import { autoDismissMs, shouldAutoDismiss } from '../lib/notifications';
import { onScreenSessionIds } from '../lib/splitPanes';
import { installFileDrop } from '../lib/terminalDrop';
import { useLatestRef } from './useLatestRef';

/**
 * Route native file drops into the pane they land on. See `lib/terminalDrop.ts`.
 *
 * App-level, not per pane: the webview emits one drag-drop stream, so N panes
 * would mean N listeners each re-deciding whose drop it was.
 */
export function useFileDrop(): void {
  useEffect(() => installFileDrop(), []);
}

/**
 * Keep the backend's `app_is_frontmost` flag in step with the window.
 *
 * The monitor loop reads it to pick tick interval, so a stale `true` costs
 * battery and a stale `false` delays state transitions. Three DOM signals
 * are needed since none alone covers both cases: `visibilitychange` fires
 * for minimise/space-switch but not another app taking focus; focus/blur
 * fire for that but not a hidden-but-focused window.
 */
export function useFrontmostSync(): void {
  const [frontmost, setFrontmost] = useState(isWindowFrontmost);

  useEffect(() => {
    const syncFrontmost = () => {
      const next = isWindowFrontmost();
      setFrontmost(next);
      invoke('set_app_frontmost', { frontmost: next }).catch(logRejection('set_app_frontmost'));
    };

    syncFrontmost();
    window.addEventListener('focus', syncFrontmost);
    window.addEventListener('blur', syncFrontmost);
    document.addEventListener('visibilitychange', syncFrontmost);
    return () => {
      window.removeEventListener('focus', syncFrontmost);
      window.removeEventListener('blur', syncFrontmost);
      document.removeEventListener('visibilitychange', syncFrontmost);
    };
  }, []);

  useOnScreenSessionsSync(frontmost);
}

function isWindowFrontmost(): boolean {
  return document.visibilityState === 'visible' && document.hasFocus();
}

/**
 * Tell the backend which sessions this window has on screen.
 *
 * The idle reaper's clock is per session; the backend knows a window is
 * frontmost but not which pane the user is looking at, so this is the only
 * signal that can answer it.
 *
 * Sent on every change to the visible set, including the empty one on blur —
 * the load-bearing half, since it's what *starts* every clock, and a window
 * that stopped reporting would look forever attended.
 *
 * Deduped against the last payload: the selector recomputes on unrelated
 * store writes (PTY pushes, status changes), which would otherwise be an IPC
 * call per monitor tick per window.
 */
function useOnScreenSessionsSync(frontmost: boolean): void {
  const activeTabId = useUiStore((s) => s.activeTabId);
  const splitPanes = useUiStore((s) => s.splitPanes);
  const lastSent = useRef<string>('');

  useEffect(() => {
    const sessionIds = onScreenSessionIds(activeTabId, splitPanes, frontmost);
    const key = sessionIds.join(',');
    if (key === lastSent.current) return;
    lastSent.current = key;
    invoke('set_focused_sessions', { sessionIds }).catch(logRejection('set_focused_sessions'));
  }, [activeTabId, splitPanes, frontmost]);
}

/**
 * One-shot: tell the user if the backend silently fell back to default
 * config at startup because `config.toml` was unreadable.
 *
 * Without this the user loses their customisations with no indication why,
 * and would re-do them against a file that's still broken. The banner
 * carries the absolute path so they can open it first.
 */
export function useConfigCorruptionNotice(): void {
  useEffect(() => {
    void (async () => {
      try {
        const corrupted = await invoke<boolean>('was_config_corrupted_on_startup');
        if (!corrupted) return;
        const path = await invoke<string>('get_config_path').catch(() => '');
        const pathLine = path ? `Config file: ${path}\n` : '';
        // The unreadable file is moved aside at startup rather than written
        // over, so the values are recoverable — but only if the banner says
        // where they went.
        const rescued = await invoke<string | null>('config_corrupt_backup_path').catch(() => null);
        const rescuedLine = rescued ? `Your previous file was kept at: ${rescued}\n` : '';
        useUiStore.getState().pushInAppNotification({
          kind: 'error',
          title: 'Settings reset to defaults',
          body:
            'Your settings file was unreadable and reset to defaults.\n' +
            pathLine +
            rescuedLine +
            'Open the file in a text editor to investigate.',
          session_id: 0,
          pane_id: null,
          // The path was printed for the user to select out of a toast and
          // paste into a shell, while the app already had a reveal command.
          action: 'reveal-config',
        });
      } catch (err) {
        // An older backend without the command rejects; no banner, no breakage.
        logRejection('was_config_corrupted_on_startup')(err);
      }
    })();
  }, []);
}

/**
 * One-shot: tell the user about config values that loaded but cannot be
 * applied — a quiet-hours bound of `"25:00"`, say.
 *
 * Separate from the corruption notice above: that means "your settings are
 * gone", this means "intact but this line does nothing" — both otherwise
 * invisible (an unusable quiet-hours window suppresses nothing silently).
 *
 * Startup is a pull because a backend emit at startup would race this
 * component's `app_notification` listener; hot reloads are pushed by the
 * backend's config watcher over that same event.
 */
export function useConfigWarningNotice(): void {
  useEffect(() => {
    void (async () => {
      try {
        const warnings = await invoke<string[]>('get_config_warnings');
        if (warnings.length === 0) return;
        useUiStore.getState().pushInAppNotification({
          kind: 'error',
          title:
            warnings.length === 1
              ? 'A setting could not be applied'
              : `${warnings.length} settings could not be applied`,
          body: warnings.join('\n\n'),
          session_id: 0,
          pane_id: null,
        });
      } catch (err) {
        // An older backend without the command rejects; no banner, no breakage.
        logRejection('get_config_warnings')(err);
      }
    })();
  }, []);
}

/**
 * One-shot: tell the user the transcript store has grown large and nothing
 * is trimming it.
 *
 * Per-session size is capped, count is not, so an install accumulates a file
 * per session forever. Reclamation (Settings › Storage, `[transcripts]
 * retain_days`) is opt-in, which leaves the people it'd help most least
 * likely to find it.
 *
 * The backend decides whether there's anything to say (see
 * `transcript_retention_notice`) and stays silent once retention is
 * configured. A pull for the same reason the config notices above are one.
 */
export function useTranscriptStorageNotice(): void {
  useEffect(() => {
    void (async () => {
      try {
        const body = await invoke<string | null>('transcript_retention_notice');
        if (!body) return;
        useUiStore.getState().pushInAppNotification({
          kind: 'storage',
          title: 'Session transcripts are using a lot of disk',
          body,
          session_id: 0,
          pane_id: null,
          // The notice names a settings section it can now open directly —
          // someone who's never thought about storage won't go looking for it.
          action: 'open-storage-settings',
        });
      } catch (err) {
        // An older backend without the command rejects; no banner, no breakage.
        logRejection('transcript_retention_notice')(err);
      }
    })();
  }, []);
}

/**
 * Adopt a `config.toml` the user edited by hand while the app was running.
 *
 * The backend watches the file and emits `config_changed` only when it
 * actually changed — a save producing identical TOML (including the app's
 * own writes) emits nothing, so this never fights the settings panel for a
 * value the user is currently dragging.
 *
 * Only the sections the renderer holds its own copy of are adopted.
 * Everything else is read through the shared lock on the backend side and is
 * already live the moment the file reloads, with no frontend involvement.
 */
export function useConfigHotReload(applySidebarConfig: (config: SidebarConfig) => void): void {
  const applyRef = useLatestRef(applySidebarConfig);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen<{
      appearance: AppearanceConfig;
      notifications: NotificationsConfig;
      sidebar: SidebarConfig;
      shortcuts: ShortcutOverrides;
      transcripts: TranscriptsConfig;
      dormancy: DormancyConfig;
      updates: UpdatesConfig;
      session_discovery: SessionDiscoveryConfig;
      terminals: TerminalsConfig;
      terminal_permissions?: TerminalPermissionsConfig;
      pricing: BillingConfig;
      budgets: BudgetsConfig;
    }>('config_changed', (event) => {
      const domain = useDomainStore.getState();
      const { payload } = event;
      domain.setAppearance(payload.appearance);
      domain.setNotifications(payload.notifications);
      domain.setShortcuts(payload.shortcuts ?? {});
      applyRef.current(payload.sidebar);
      // Same sections `useStartupRestore` seeds the store with — every one of
      // them holds a copy that a hand edit would otherwise leave stale until
      // the next launch.
      domain.setTranscripts(payload.transcripts);
      domain.setDormancy(payload.dormancy);
      domain.setUpdates(payload.updates);
      domain.setSessionDiscovery(payload.session_discovery);
      domain.setTerminals(payload.terminals);
      domain.setTerminalPermissions(payload.terminal_permissions ?? DEFAULT_TERMINAL_PERMISSIONS);
      domain.setBilling({
        billing_mode: payload.pricing?.billing_mode ?? DEFAULT_BILLING.billing_mode,
        ...(payload.pricing?.monthly_fee_usd === undefined
          ? {}
          : { monthly_fee_usd: payload.pricing.monthly_fee_usd }),
      });
      domain.setBudgets(payload.budgets);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [applyRef]);
}

/**
 * Auto-dismiss the active in-app banner, except errors.
 *
 * Errors stay until the user clicks the ×. A timeout on "Failed to start
 * session: claude not found on your PATH" vanishes before most people finish
 * reading it, and that message is the entire remedy.
 *
 * `paused` holds the banner while the user is reading or reaching for its
 * action button — a timer that fires under a hovering cursor or a focused
 * button takes the remedy away mid-move, and a screen reader mid-sentence.
 */
export function useNotificationAutoDismiss(
  active: InAppNotification | null,
  remove: (id: number) => void,
  paused = false,
): void {
  useEffect(() => {
    if (!active || paused) return;
    if (active.persistent || !shouldAutoDismiss(active.kind)) return;
    const timer = window.setTimeout(() => remove(active.id), autoDismissMs(active.kind));
    return () => window.clearTimeout(timer);
  }, [active, remove, paused]);
}

/** Re-apply the CSS custom-property token set whenever appearance changes. */
export function useAppearanceTheme(appearance: AppearanceConfig): void {
  useEffect(() => {
    applyAppearanceTheme(appearance);
  }, [appearance]);
}

/** Open the settings panel when the native app menu's item is chosen. */
export function useSettingsMenuListener(onOpen: () => void): void {
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen('open-settings', () => onOpen()).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // `onOpen` is a setState-style callback from the caller; re-binding the
    // native listener on every render would be pure churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

/**
 * Menu ids answered here rather than through the chord runner.
 */
export const MENU_ONLY_COMMANDS = [
  'fan_out',
  'rescan_external',
  'search_failed_this_week',
  'toggle_attention_inbox',
  'show_notification_centre',
  'insert_prompt_template',
  'manage_prompt_templates',
  'broadcast_prompt',
  'show_tutorial',
  'start_tour',
  'show_shortcuts',
  'show_integrations',
] as const;
type MenuOnlyCommand = (typeof MENU_ONLY_COMMANDS)[number];

/** Menu ids the native submenus hand to the renderer to answer. */
export type MenuCommand = ShortcutActionId | MenuOnlyCommand;

const SHORTCUT_IDS: ReadonlySet<string> = new Set(SHORTCUT_ACTIONS.map((a) => a.id));

/**
 * Route the native menus to the app.
 *
 * The discoverability half of the keyboard: a user who knows no chord finds
 * every feature in the menu bar. An id that names a rebindable action goes
 * through `runShortcut`, the same dispatcher its chord uses, so a menu item
 * can never drift from its keystroke. The rest are features with no chord.
 */
export function useMenuCommands(handlers: {
  runShortcut: ShortcutRunner;
  onFanOut: () => void;
  onSearchFailedThisWeek: () => void;
  onOpenPromptTemplates: (mode: 'insert' | 'manage') => void;
  onOpenBroadcast: () => void;
  onShowTutorial: () => void;
  onStartTour: () => void;
  onShowShortcuts: () => void;
  onShowIntegrations: () => void;
}): void {
  const handlersRef = useLatestRef(handlers);
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen<MenuCommand>('menu-command', (event) => {
      const h = handlersRef.current;
      const id = event.payload;
      if (SHORTCUT_IDS.has(id)) return h.runShortcut(id as ShortcutActionId);
      const ui = useUiStore.getState();
      switch (id as MenuOnlyCommand) {
        case 'fan_out':
          return h.onFanOut();
        case 'rescan_external':
          void invoke('rescan_external_sessions').catch(logRejection('rescan_external_sessions'));
          return;
        case 'search_failed_this_week':
          return h.onSearchFailedThisWeek();
        case 'toggle_attention_inbox':
          return ui.toggleAttentionInbox();
        case 'show_notification_centre':
          return ui.setNotificationCentreOpen(true);
        case 'insert_prompt_template': {
          // Insert queues into the focused session; with none, managing the
          // templates is the only thing the modal could do anyway.
          const sessionId =
            ui.activeTabId === null
              ? null
              : sessionIdForTab(ui.activeTabId, useDomainStore.getState().supportingTerminals);
          return h.onOpenPromptTemplates(sessionId === null ? 'manage' : 'insert');
        }
        case 'manage_prompt_templates':
          return h.onOpenPromptTemplates('manage');
        case 'broadcast_prompt':
          return h.onOpenBroadcast();
        case 'show_tutorial':
          return h.onShowTutorial();
        case 'start_tour':
          return h.onStartTour();
        case 'show_shortcuts':
          return h.onShowShortcuts();
        case 'show_integrations':
          return h.onShowIntegrations();
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [handlersRef]);
}

/**
 * Keep `activeTabId` inside the visible set.
 *
 * When the visible tabs change and the focused one is no longer among them,
 * prefer the tab last used for this project, falling back to the most
 * recently opened visible tab.
 *
 * A "tab set changed" safety net, not an every-switch handler, so
 * `visibleTabs` is the only trigger: `selectedProjectId` is already a
 * dependency of the `visibleTabs` derivation, and re-running on
 * `activeTabId` changes would be churn.
 *
 * The other two are read through a ref, not omitted from the deps, so the
 * narrowing stays structural: a disabled lint rule stays safely disabled if
 * one of them later gains a source the effect needs to re-run for.
 */
export function useActiveTabRehome(
  visibleTabs: TabId[],
  activeTabId: TabId | null,
  selectedProjectId: number | null,
): void {
  const latest = useLatestRef({ activeTabId, selectedProjectId });
  useEffect(() => {
    if (visibleTabs.length === 0) return;
    const { activeTabId: active, selectedProjectId: projectId } = latest.current;
    if (active != null && visibleTabs.includes(active)) return;
    const ui = useUiStore.getState();
    const remembered = projectId != null ? ui.lastActiveTabByProject[projectId] : undefined;
    ui.setActiveTab(
      remembered !== undefined && visibleTabs.includes(remembered)
        ? remembered
        : visibleTabs[visibleTabs.length - 1],
    );
  }, [visibleTabs, latest]);
}
