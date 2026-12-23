import { useCallback, useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import {
  AppearanceConfig,
  NotificationsConfig,
  Session,
  SidebarConfig,
  SupportingTerminal,
  Project,
  TranscriptsConfig,
  DormancyConfig,
  UpdatesConfig,
  DEFAULT_TRANSCRIPTS,
  DEFAULT_DORMANCY,
  DEFAULT_UPDATES,
  DEFAULT_SESSION_DISCOVERY,
  DEFAULT_TERMINALS,
  SessionDiscoveryConfig,
  TerminalsConfig,
  DEFAULT_BILLING,
  BillingConfig,
  DEFAULT_BUDGETS,
  BudgetsConfig,
  DEFAULT_TERMINAL_PERMISSIONS,
  TerminalPermissionsConfig,
} from '../types';
import type { ShortcutOverrides } from '../lib/keybindings';
import { sanitizeActionIds } from '../lib/recentActions';
import { isMainWindow, requestedSessionId } from '../lib/appWindow';
import { whenPtyOutputBound } from '../lib/ptyOutputGate';
import { useLatestRef } from './useLatestRef';
import { isLiveSessionStatus } from '../lib/selection';
import { resumeSessionsInOrder, resumeTerminalTabs } from '../lib/resumeTerminalTabs';
import {
  notifyError,
  readNotificationPermission,
  requestNotificationPermission,
} from '../lib/notifications';

export interface StartupRestoreOptions {
  /** Adopt the persisted `[sidebar]` block once settings have been read. */
  applySidebarConfig: (config: SidebarConfig) => void;
  /**
   * Called on every exit from the restoring pass — success, thrown IPC error,
   * or superseded scan. Opens the tab-order persistence gate.
   */
  onRestoreSettled: () => void;
}

/**
 * Startup data load and tab restore, plus the refresh paths that re-run it.
 *
 * Returns `reload(restoreTabs)`, which `SettingsPanel` calls after a
 * successful import. Tab restoration only ever runs for the mount call:
 * re-running it after a replace-mode import would try to spawn shells for
 * sessions whose PTYs were just torn down.
 *
 * Three rules hold here and are each load-bearing:
 *
 * 1. **Settings and session restore are guarded separately, not under one
 *    `try`, and run concurrently.** They share no data, so neither needs to
 *    wait for the other; the settings half ends in an OS permission prompt,
 *    which would otherwise hold the whole tab restore behind a notifications
 *    dialog. Each half falls back to its defaults and raises its own banner —
 *    the only signal available, since a release WKWebView build has no
 *    console to read an unhandled rejection from.
 * 2. **The generation guard scopes to store seeding only, never to the tab
 *    restore.** Only the mount call restores; every other caller passes
 *    `restoreTabs=false`. Bailing outright on supersession would silently
 *    skip the entire restore — easy to hit, since the background discovery
 *    scan's `recent_projects_updated` fires a second or two after startup,
 *    while the settings half can still be parked on a permission dialog.
 * 3. **The store is seeded with the union of live sessions and open-tab
 *    sessions, on every refresh.** Startup crash-recovery marks every
 *    previously active/waiting session ended before the frontend connects,
 *    so `get_active_sessions` omits them — and a tab whose session is
 *    missing from the store is filtered straight back out by
 *    `computeVisibleTabs`, no matter what `pendingRestoreResume` says.
 */
export function useStartupRestore(options: StartupRestoreOptions): {
  reload: (restoreTabs: boolean) => Promise<void>;
} {
  const optionsRef = useLatestRef(options);

  // Monotonic guard. Each invocation bumps this and captures the value before
  // awaiting the session scan; if a newer invocation started while we were
  // awaiting, the stale scan bails instead of stomping fresher store state.
  const generationRef = useRef(0);

  const loadInitialState = useCallback(
    async (restoreTabs: boolean) => {
      const generation = ++generationRef.current;
      const domain = useDomainStore.getState();

      invoke<Project[]>('list_projects')
        .then(domain.setProjects)
        .catch((err) => notifyError('Failed to load projects', err));
      invoke<number[]>('list_favorites')
        .then(domain.setFavorites)
        .catch((err) => notifyError('Failed to load favorites', err));

      // ── Half 1: settings ────────────────────────────────────────────────────
      //
      // Started, not awaited. The two halves write disjoint slices of the
      // store and neither reads what the other wrote — see rule 1 above.
      const settingsLoaded = (async () => {
        try {
          const cfg = await invoke<{
            appearance: AppearanceConfig;
            notifications: NotificationsConfig;
            sidebar: SidebarConfig;
            shortcuts: ShortcutOverrides;
            actions?: { favorites?: string[] };
            transcripts: TranscriptsConfig;
            dormancy: DormancyConfig;
            updates: UpdatesConfig;
            pricing?: BillingConfig;
            budgets?: BudgetsConfig;
            session_discovery?: SessionDiscoveryConfig;
            terminals?: TerminalsConfig;
            terminal_permissions?: TerminalPermissionsConfig;
          }>('get_config');
          domain.setAppearance(cfg.appearance);
          domain.setNotifications(cfg.notifications);
          // `?? DEFAULT_X` guards a build that predates the section, which
          // would otherwise leave `undefined` where the panel reads it.
          domain.setTranscripts(cfg.transcripts ?? DEFAULT_TRANSCRIPTS);
          domain.setDormancy(cfg.dormancy ?? DEFAULT_DORMANCY);
          domain.setUpdates(cfg.updates ?? DEFAULT_UPDATES);
          // Same guard: the two sections with no frontend until the Advanced panel.
          domain.setSessionDiscovery(cfg.session_discovery ?? DEFAULT_SESSION_DISCOVERY);
          domain.setTerminals(cfg.terminals ?? DEFAULT_TERMINALS);
          domain.setTerminalPermissions(cfg.terminal_permissions ?? DEFAULT_TERMINAL_PERMISSIONS);
          // `[pricing]` also carries the model rate table, unused here — only
          // the two billing fields are read, falling back to API billing on
          // an older cached response.
          domain.setBilling({
            billing_mode: cfg.pricing?.billing_mode ?? DEFAULT_BILLING.billing_mode,
            ...(cfg.pricing?.monthly_fee_usd === undefined
              ? {}
              : { monthly_fee_usd: cfg.pricing.monthly_fee_usd }),
          });
          domain.setBudgets(cfg.budgets ?? DEFAULT_BUDGETS);
          // `?? {}`: the one case the type doesn't cover.
          domain.setShortcuts(cfg.shortcuts ?? {});
          domain.setFavoriteActions(sanitizeActionIds(cfg.actions?.favorites ?? []));
          optionsRef.current.applySidebarConfig(cfg.sidebar);

          let permission = await readNotificationPermission();
          if (cfg.notifications.enabled && permission === 'default') {
            permission = await requestNotificationPermission();
          }
          domain.setNotificationPermission(permission);
        } catch (err) {
          notifyError('Failed to load settings', err);
        }
      })();

      // ── Half 2: sessions, terminals, and the tab restore ────────────────────
      try {
        // Stamped before the calls go out: `reconcileSessions` compares it
        // against each session's last event-driven transition to decide which
        // side is actually newer, so it must predate the DB read.
        const scanStartedAt = Date.now();
        const [liveSessions, openTabSessions, terminals] = await Promise.all([
          invoke<Session[]>('get_active_sessions'),
          invoke<Session[]>('get_open_tab_sessions'),
          invoke<SupportingTerminal[]>('list_all_supporting_terminals'),
        ]);

        // Union, live scan winning on overlap, then reconciled so a status
        // event that landed mid-scan isn't stomped.
        const sessionsById = new Map<number, Session>();
        for (const s of openTabSessions) sessionsById.set(s.id, s);
        for (const s of liveSessions) sessionsById.set(s.id, s);
        if (generation === generationRef.current) {
          domain.reconcileSessions([...sessionsById.values()], scanStartedAt);
          domain.setSupportingTerminals(terminals);
        }

        // Secondary windows open empty — with one exception. The saved layout is one global
        // list; restoring it into every window would give N copies of the same tabs on the
        // same PTYs, not what "another window" means. But a window opened *for* a session
        // should show it.
        if (!isMainWindow()) {
          const requested = requestedSessionId();
          const session = requested === null ? undefined : sessionsById.get(requested);
          if (session) {
            domain.openTab(session.id);
            useUiStore.getState().setActiveTab(session.id);
            useUiStore.getState().setSelection({ kind: 'session', id: session.id });
            // Dormant unless it is already live: a satellite must not spawn a
            // process for a session the main window is showing as stopped.
            if (!isLiveSessionStatus(session.status)) {
              useUiStore.getState().setPendingRestoreResume([session.id]);
            }
          }
          return;
        }
        if (!restoreTabs) return;

        // Re-opens every tab open at shutdown, in saved `tab_position` order,
        // REGARDLESS of status — load-bearing, not lax: crash-recovery
        // already closed out every previously-live session, so filtering to
        // live ones here would restore nothing.
        //
        // Live sessions are restored eagerly (PTY + supporting terminals);
        // everything else comes back DORMANT — layout intact, no process
        // spawns until focused.
        //
        // `extraActive` covers live sessions with no saved position: the
        // first launch after the tab_position migration, and sessions
        // created moments before a crash, before the debounced persist could fire.
        const restoredIds = new Set(openTabSessions.map((s) => s.id));
        const extraActive = liveSessions.filter(
          (s) => isLiveSessionStatus(s.status) && !restoredIds.has(s.id),
        );
        const toRestore = [...openTabSessions, ...extraActive];

        useUiStore
          .getState()
          .setPendingRestoreResume(
            toRestore.filter((s) => !isLiveSessionStatus(s.status)).map((s) => s.id),
          );

        // Every session tab first, synchronously and in saved order — store
        // writes, not IPC — so the layout is on screen before any process is asked for.
        for (const session of toRestore) domain.openTab(session.id);

        // Focus the first tab in saved order, preferring a live one so
        // startup focus (and the lazy resume it triggers) doesn't land on a
        // dormant session when a running one is available. `openTab` left
        // focus on the LAST tab opened, so this is a deliberate re-home.
        const focusTarget = toRestore.find((s) => isLiveSessionStatus(s.status)) ?? toRestore[0];
        if (focusTarget) useUiStore.getState().setActiveTab(focusTarget.id);

        // Spawning is exactly what the dormant restore exists to avoid, so only
        // live sessions get processes.
        const terminalsFor = (id: number) => terminals.filter((t) => t.session_id === id);
        const live = toRestore.filter((s) => isLiveSessionStatus(s.status)).map((s) => s.id);

        // The focused session goes first, on its own: it's what the user is
        // looking at, so making it wait behind a fan-out would trade the
        // latency that matters for the latency that doesn't. Also the first
        // live session in saved order, so its shells still land ahead of everyone else's.
        const [firstLive, ...rest] = live;
        // Nothing spawns until this window can receive PTY output. A resumed
        // tool prints its first lines immediately, and bytes emitted before
        // `pty_output` is bound are dropped — the replay handoff repaints the
        // screen, so the loss shows up only as missing scrollback. See
        // `lib/ptyOutputGate.ts`.
        if (firstLive !== undefined) {
          await whenPtyOutputBound();
          await resumeTerminalTabs(firstLive, terminalsFor(firstLive));
        }
        await resumeSessionsInOrder(rest, terminalsFor);
      } catch (err) {
        notifyError('Failed to restore your session tabs', err);
      } finally {
        if (restoreTabs) optionsRef.current.onRestoreSettled();
      }

      // Awaited last so `reload()`'s promise still means "everything this
      // call was going to do is done" (`SettingsPanel` waits on it after an
      // import); it's been running alongside half 2 all along.
      await settingsLoaded;
    },
    [optionsRef],
  );

  useEffect(() => {
    void loadInitialState(true);
  }, [loadInitialState]);

  // Re-fetch after the background discovery scan finishes. Discovery runs at
  // startup without blocking the window, so first paint shows
  // whatever was already in the DB and this fills in newly-imported external
  // sessions. Same path as the post-import refresh — no tab restore, the user
  // is already past first paint.
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void listen('recent_projects_updated', () => {
      void loadInitialState(false);
    }).then((fn) => {
      // The listener can resolve after unmount; drop it immediately rather
      // than leaving it bound to a dead component.
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [loadInitialState]);

  return { reload: loadInitialState };
}
