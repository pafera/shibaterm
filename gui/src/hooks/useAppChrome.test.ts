import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const h = vi.hoisted(() => ({
  listeners: {} as Record<string, (event: { payload: unknown }) => void>,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    h.listeners[event] = handler;
    return () => {
      delete h.listeners[event];
    };
  }),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

import { MENU_ONLY_COMMANDS, useConfigHotReload, useMenuCommands } from './useAppChrome';
import { SHORTCUT_ACTIONS } from '../lib/keybindings';
// Read as text: the menu lives in the webview process.
import menuSpec from '../../../webview/src/wv/menu_spec.shiba?raw';
import { useDomainStore } from '../stores/domain';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_SIDEBAR,
  DEFAULT_TRANSCRIPTS,
  DEFAULT_DORMANCY,
  DEFAULT_UPDATES,
  DEFAULT_SESSION_DISCOVERY,
  DEFAULT_TERMINALS,
  DEFAULT_BUDGETS,
  DEFAULT_TERMINAL_PERMISSIONS,
} from '../types';

/** A `config_changed` payload with every section the renderer caches, all non-default. */
function payload() {
  return {
    appearance: { ...DEFAULT_APPEARANCE, ui_theme: 'Dracula' },
    notifications: { ...DEFAULT_NOTIFICATIONS, enabled: true },
    sidebar: { ...DEFAULT_SIDEBAR, width_percent: 30 },
    shortcuts: { close_tab: 'CmdOrCtrl+W' },
    transcripts: { ...DEFAULT_TRANSCRIPTS, max_bytes: 42 },
    dormancy: { ...DEFAULT_DORMANCY, end_idle_sessions_after_mins: 42 },
    updates: { ...DEFAULT_UPDATES, check_enabled: false },
    session_discovery: { ...DEFAULT_SESSION_DISCOVERY, purge_bench_projects: true },
    terminals: { ...DEFAULT_TERMINALS, max_live: 12 },
    terminal_permissions: { ...DEFAULT_TERMINAL_PERMISSIONS, osc52_clipboard: 'off' as const },
    pricing: { billing_mode: 'subscription' as const, monthly_fee_usd: 200 },
    budgets: { ...DEFAULT_BUDGETS, session_usd: 5 },
  };
}

describe('useConfigHotReload', () => {
  beforeEach(() => {
    h.listeners = {};
    useDomainStore.setState({
      appearance: DEFAULT_APPEARANCE,
      notifications: DEFAULT_NOTIFICATIONS,
      transcripts: DEFAULT_TRANSCRIPTS,
      dormancy: DEFAULT_DORMANCY,
      updates: DEFAULT_UPDATES,
      sessionDiscovery: DEFAULT_SESSION_DISCOVERY,
      terminals: DEFAULT_TERMINALS,
      terminalPermissions: DEFAULT_TERMINAL_PERMISSIONS,
      budgets: DEFAULT_BUDGETS,
      billing: { billing_mode: 'api' },
      shortcuts: {},
    });
  });

  // A hand-edited config.toml used to leave [budgets] and [dormancy] (and
  // every other cached section but appearance/notifications/sidebar/
  // shortcuts) stuck at whatever the app last loaded, live only after a
  // restart.
  it('adopts every section the renderer caches, not just the original four', () => {
    let appliedSidebar: unknown;
    renderHook(() => useConfigHotReload((sidebar) => (appliedSidebar = sidebar)));

    h.listeners.config_changed({ payload: payload() });

    const s = useDomainStore.getState();
    expect(s.appearance.ui_theme).toBe('Dracula');
    expect(s.notifications.enabled).toBe(true);
    expect(appliedSidebar).toEqual({ ...DEFAULT_SIDEBAR, width_percent: 30 });
    expect(s.shortcuts).toEqual({ close_tab: 'CmdOrCtrl+W' });
    expect(s.transcripts.max_bytes).toBe(42);
    expect(s.dormancy.end_idle_sessions_after_mins).toBe(42);
    expect(s.updates.check_enabled).toBe(false);
    expect(s.sessionDiscovery.purge_bench_projects).toBe(true);
    expect(s.terminals.max_live).toBe(12);
    expect(s.terminalPermissions.osc52_clipboard).toBe('off');
    expect(s.budgets.session_usd).toBe(5);
    expect(s.billing).toEqual({ billing_mode: 'subscription', monthly_fee_usd: 200 });
  });

  // The handler omitted [terminal_permissions], so a hand-edited
  // osc52_clipboard/allow_file_links was ignored until restart while TerminalTab
  // kept reading the stale store at OSC time.
  it('adopts [terminal_permissions] from a hot reload', () => {
    renderHook(() => useConfigHotReload(() => {}));

    h.listeners.config_changed({ payload: payload() });

    expect(useDomainStore.getState().terminalPermissions.osc52_clipboard).toBe('off');
  });
});

function rendererMenuIds(): string[] {
  return [...menuSpec.matchAll(/[\s([]item\("([a-z_]+)", "/g)].map((m) => m[1]);
}

describe('useMenuCommands', () => {
  const HOST_ANSWERED = new Set(['reveal_config', 'reveal_logs']);

  it('puts every rebindable action in the menu bar', () => {
    const ids = new Set(rendererMenuIds());
    for (const action of SHORTCUT_ACTIONS) {
      expect(ids, `${action.id} has no menu item`).toContain(action.id);
    }
  });

  it('routes every id the menu emits', () => {
    const ids = rendererMenuIds();
    expect(ids.length).toBeGreaterThan(SHORTCUT_ACTIONS.length);
    const handled = new Set<string>([
      ...SHORTCUT_ACTIONS.map((a) => a.id),
      ...MENU_ONLY_COMMANDS,
      ...HOST_ANSWERED,
    ]);
    for (const id of ids) expect(handled, `${id} is not routed`).toContain(id);
    for (const id of MENU_ONLY_COMMANDS) expect(ids, `${id} has no menu item`).toContain(id);
  });

  it('dispatches rebindable ids through the chord runner and the rest to their handler', async () => {
    const handlers = {
      runShortcut: vi.fn(),
      onFanOut: vi.fn(),
      onSearchFailedThisWeek: vi.fn(),
      onOpenPromptTemplates: vi.fn(),
      onOpenBroadcast: vi.fn(),
      onShowTutorial: vi.fn(),
      onStartTour: vi.fn(),
      onShowShortcuts: vi.fn(),
      onShowIntegrations: vi.fn(),
    };
    renderHook(() => useMenuCommands(handlers));
    await vi.waitFor(() => expect(h.listeners['menu-command']).toBeDefined());

    h.listeners['menu-command']({ payload: 'split_pane_right' });
    expect(handlers.runShortcut).toHaveBeenCalledWith('split_pane_right');

    h.listeners['menu-command']({ payload: 'fan_out' });
    expect(handlers.onFanOut).toHaveBeenCalledOnce();

    // No focused session: insert has nowhere to queue, so it opens manage.
    h.listeners['menu-command']({ payload: 'insert_prompt_template' });
    expect(handlers.onOpenPromptTemplates).toHaveBeenCalledWith('manage');
    expect(handlers.runShortcut).toHaveBeenCalledOnce();
  });
});
