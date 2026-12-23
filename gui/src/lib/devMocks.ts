/**
 * Dev-only IPC shim so `npm run dev` in a plain browser doesn't crash on
 * `window.__TAURI_INTERNALS__` being undefined. Only ever imported from
 * `main.tsx` behind `import.meta.env.DEV`, so a production build never
 * bundles this module or the fixtures below — see `check-bundle-size.mjs`.
 */
import { mockIPC, mockWindows } from '@tauri-apps/api/mocks';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_BILLING,
  DEFAULT_BUDGETS,
  DEFAULT_DORMANCY,
  DEFAULT_NOTIFICATIONS,
  DEFAULT_SESSION_DISCOVERY,
  DEFAULT_SIDEBAR,
  DEFAULT_TERMINALS,
  DEFAULT_TRANSCRIPTS,
  DEFAULT_UPDATES,
  Project,
  Session,
} from '../types';

const FIXTURE_PROJECTS: Project[] = [
  {
    id: 1,
    name: 'shibaterm',
    path: '/dev/fixture/shibaterm',
    bg_color: '#5b8def',
    terminal_theme: null,
    discovered: false,
    auto_accept: false,
    transcripts_enabled: null,
    notifications_mode: null,
    created_at: null,
    updated_at: null,
    workspace: null,
    archived: false,
  },
];

const FIXTURE_SESSIONS: Session[] = [
  {
    id: 1,
    project_id: 1,
    tool: 'claude-code',
    pane_id: null,
    pid: null,
    cwd: '/dev/fixture/shibaterm',
    bg_color: null,
    started_at: new Date().toISOString(),
    ended_at: null,
    status: 'waiting',
    external_id: null,
    title: 'Fixture session',
    exit_code: null,
    tab_position: 0,
    auto_accept: false,
    input_tokens: 0,
    output_tokens: 0,
    cached_tokens: 0,
    cache_write_tokens: 0,
    subagent_tokens: 0,
    model: null,
    git_branch: null,
    git_head_start: null,
    parent_session_id: null,
    remote_host: null,
    fan_out_group: null,
    tags: null,
    transcript_missing: false,
    pending_approval: null,
  },
];

const FIXTURE_CONFIG = {
  appearance: DEFAULT_APPEARANCE,
  notifications: DEFAULT_NOTIFICATIONS,
  sidebar: DEFAULT_SIDEBAR,
  shortcuts: {},
  actions: { favorites: [] },
  transcripts: DEFAULT_TRANSCRIPTS,
  dormancy: DEFAULT_DORMANCY,
  updates: DEFAULT_UPDATES,
  pricing: DEFAULT_BILLING,
  budgets: DEFAULT_BUDGETS,
  session_discovery: DEFAULT_SESSION_DISCOVERY,
  terminals: DEFAULT_TERMINALS,
};

/** Commands the app calls on the way to first paint; everything else no-ops. */
const STARTUP_FIXTURES: Record<string, unknown> = {
  list_projects: FIXTURE_PROJECTS,
  list_favorites: [],
  get_active_sessions: FIXTURE_SESSIONS,
  get_open_tab_sessions: [],
  list_all_supporting_terminals: [],
  get_config: FIXTURE_CONFIG,
  get_config_path: '/dev/fixture/config.toml',
  get_config_warnings: [],
  was_config_corrupted_on_startup: false,
  config_corrupt_backup_path: null,
  transcript_retention_notice: null,
  // Fired by background hooks on every mount regardless of which panel is
  // open (window chrome, PTY subscriptions, diagnostics), not gated behind
  // a user action — same tier as the fixtures above, just not part of the
  // startup await chain.
  log_diagnostic: undefined,
  'plugin:path|resolve_directory': '/dev/fixture/home',
  'plugin:window|set_title': undefined,
  set_pty_subscriptions: undefined,
  set_focused_sessions: undefined,
  list_recent_projects: [],
  get_budget_status: null,
  list_session_activity: {},
  list_stuck_sessions: {},
  // Placeholders cover a component until this resolves (`NewSessionModal`,
  // the command palette's fork/new-session items) — an empty list leaves
  // them in place rather than forcing a fixture per tool.
  list_tool_capabilities: [],
};

export function setupDevMocks(): void {
  mockWindows('main');
  mockIPC(
    (cmd) => {
      if (cmd in STARTUP_FIXTURES) return STARTUP_FIXTURES[cmd];
      // Every real command returns `Result<T>` — a production caller never
      // sees `undefined` on success. Resolving it here for anything missing
      // a fixture let a dev-only crash (destructuring the fixture-less
      // result) through unnoticed; `no-floating-promises` guarantees every
      // `invoke` site already handles a rejection.
      throw new Error(`devMocks: no fixture for "${cmd}" — add one to STARTUP_FIXTURES`);
    },
    { shouldMockEvents: true },
  );
}
