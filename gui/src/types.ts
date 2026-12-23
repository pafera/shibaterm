export interface Project {
  id: number;
  name: string;
  path: string;
  bg_color: string | null;
  terminal_theme: string | null;
  discovered: boolean;
  auto_accept: boolean;
  /** Per-project override of `[transcripts] enabled`; `null` inherits global. */
  transcripts_enabled: boolean | null;
  /**
   * Per-project override of `[notifications]`; `null` inherits global.
   */
  notifications_mode: NotificationMode | null;
  created_at: string | null;
  updated_at: string | null;
  /**
   * Free-text group the sidebar sorts this project under. `null` = ungrouped.
   * A tag, not a `workspaces` FK — a workspace has no properties beyond its
   * name, so renaming one is an update over projects rather than one row.
   */
  workspace: string | null;
  /**
   * Hidden from the main list, kept in history. Not a delete — `delete_project`
   * is what actually takes sessions/transcripts/spend with it.
   */
  archived: boolean;
}

/**
 * How much a project is allowed to notify about, overriding `[notifications]`.
 * `'all'` isn't the same as inheriting — it keeps waiting notifications even
 * if later disabled globally. `notifications.enabled = false` still wins over
 * every value here.
 */
export type NotificationMode = 'all' | 'finish-only' | 'mute';

/**
 * Falls back to `string & {}` for `SessionStatus::Unknown(_)`: a database written by a newer
 * build can carry a status this build hasn't heard of, which used to parse as `crashed` — the
 * most alarming thing the UI can say about a fine session. `src/lib/sessionStatus.ts` degrades
 * unknowns to a neutral marker instead.
 */
export type SessionStatus = 'active' | 'waiting' | 'ended' | 'crashed' | (string & {});

/**
 * Falls back to `string & {}` for `Tool::Custom(_)`, keeping the union open without erasing
 * literal-narrowing for known values. Display helpers and the known-id list live in
 * `src/lib/tool.ts`.
 */
export type Tool =
  'claude-code' | 'codex' | 'copilot' | 'opencode' | 'pi' | 'shibacode' | 'shell' | (string & {});

export interface Session {
  id: number;
  project_id: number;
  tool: Tool;
  pane_id: number | null;
  pid: number | null;
  cwd: string;
  bg_color: string | null;
  started_at: string;
  ended_at: string | null;
  status: SessionStatus;
  external_id: string | null;
  title: string | null;
  exit_code: number | null;
  tab_position: number | null;
  /**
   * True when this process was actually launched with its tool's auto-accept
   * flag; drives the tab badge. Not `Project.auto_accept` (a live-flippable
   * setting) — reading that instead would vanish the badge the instant the
   * setting flips, while the already-running session kept approvals disabled.
   */
  auto_accept: boolean;
  /**
   * Running token totals from the monitor. All-zero means "nothing
   * recorded", NOT "free" — the UI must omit the block, not render 0.
   *
   * Three flat fields, not a nested `TokenTotals`: `syncListInPlace` does a
   * *shallow* compare requiring primitive fields — a nested object gets a
   * fresh identity every scan and would mark every row changed forever.
   * `sessionUsage()` in `lib/tokens.ts` reassembles the grouped form.
   */
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  cache_write_tokens: number;
  /**
   * How many of the tokens above a subagent spent. Part of them, never a
   * fifth counter beside them — a subagent is billed to the session that
   * dispatched it. Tokens, not money: the four buckets price differently,
   * so this share of the tokens is not that share of the cost. `0` means
   * none observed, which includes every session predating the split.
   */
  subagent_tokens: number;
  /**
   * Model id the tool last reported, verbatim; `null` if never named. A
   * display label, not a pricing key — a multi-model session is priced from
   * a per-model ledger, not this field.
   */
  model: string | null;
  /** Branch checked out when the session started; `null` outside a git worktree. */
  git_branch: string | null;
  /** Full SHA HEAD pointed at when the session started. The diff's base. */
  git_head_start: string | null;
  /** The session this one was forked from, or `null`. Set once, at fork time. */
  parent_session_id: number | null;
  /**
   * The machine this session runs on, or `null` for local (the common case).
   * A remote session has no local cwd, so no git context/diff, and its
   * status comes from the screen heuristic, not authoritatively.
   */
  remote_host: string | null;
  /**
   * The fan-out that produced this session, if any — an opaque id shared by
   * every session one fan-out started, so their diffs can be compared later.
   */
  fan_out_group: string | null;
  /**
   * The session's tags, comma-joined in canonical form, or `null` when
   * untagged.
   *
   * A string, not `string[]`, for the same reason the token counters are flat
   * fields: `syncListInPlace` compares rows shallowly, and an array field gets
   * a fresh identity on every scan. Split it with `sessionTags()` in
   * `lib/sessionTags.ts`, never by hand — the canonical form is what a
   * `tag:` search matches against.
   */
  tags: string | null;
  /**
   * True when the last clean discovery scan of this session's tool found no
   * transcript at the path the row names — the tool pruned it.
   *
   * Resume cannot work for such a session and its tokens can never be
   * re-tallied, so the row says so instead of failing inside the tool. Only a
   * scan that could read its root ever sets this, so an unreadable directory
   * never reads as "every transcript is gone".
   */
  transcript_missing: boolean;
  /**
   * What the tool is blocked on approving, while `status` is `'waiting'` for
   * that reason; `null` otherwise. A field beside `status`, not a fifth
   * status, so older builds reading the same database still see `waiting`.
   * Render through `displayStatus()` in `lib/sessionStatus.ts`.
   */
  pending_approval: string | null;
}

/**
 * One remembered new-session or fan-out configuration. Mirrors
 * `db::presets::SessionPreset`.
 *
 * `tools` is comma-joined for the same reason `Session.tags` is: fan-out picks
 * several, and a list field would defeat the shallow row compare.
 */
export interface SessionPreset {
  id: number;
  scope: PresetScope;
  path: string;
  tools: string;
  /** Worktree branch (new session) or branch prefix (fan-out); `null` for neither. */
  branch: string | null;
  remote_host: string | null;
  /** The fan-out prompt; `null` for the new-session scope, which has no prompt. */
  prompt: string | null;
  used_at: string;
}

/** Which modal a preset belongs to. Mirrors `SCOPE_NEW` / `SCOPE_FANOUT`. */
export type PresetScope = 'new' | 'fanout';

/**
 * A named, reusable prompt body with `{{placeholder}}` fields. Mirrors
 * `db::prompt_templates::PromptTemplate`.
 */
export interface PromptTemplate {
  id: number;
  name: string;
  body: string;
  created_at: string;
  updated_at: string;
}

/**
 * `input` EXCLUDES `cached` — cached input bills at roughly a tenth of the fresh rate.
 */
export interface TokenTotals {
  /** Fresh input. Excludes both cache buckets. */
  input: number;
  output: number;
  /** Cache *reads*, billed at roughly a tenth of `input`. */
  cached: number;
  /**
   * Cache *writes* with the 5-minute TTL, billed ABOVE `input` (1.25x).
   * Own bucket, not summed into `input`, which under-costs cache-heavy sessions.
   */
  cache_write: number;
  /**
   * Cache *writes* with the 1-hour TTL, billed at 2x `input` — a different
   * product at a different price from `cache_write`, so a separate bucket.
   * Absent on a payload or a flat `Session` that predates the split, and on
   * the flat columns, which carry the 5-minute product only.
   */
  cache_write_1h?: number;
}

/**
 * What the pricing table (see `CostEstimate` below) could and couldn't
 * account for. Four fields, four states — collapsing any two flatters the
 * number. `usd` is a floor over measured-and-priced sessions.
 * `unpriced_sessions` counts sessions whose tokens were counted but whose
 * model has no table entry. `unmeasured_sessions` counts sessions whose tool
 * reported no usage at all. `long_context_sessions` counts sessions in `usd`
 * but billed at a family's standard rate rather than the long-context tier
 * (per-turn logs can't recover the share above the boundary). Rendering
 * `usd` alone presents a floor as a total.
 */
/**
 * How the user pays for the tokens ShibaTerm counts.
 *
 * The price table answers "what would these tokens cost at list price" —
 * the whole answer under `api`, the wrong frame under `subscription` where
 * marginal cost is zero. Arithmetic is identical; only the label changes.
 */
export type BillingMode = 'api' | 'subscription';

/**
 * The billing half of `[pricing]` in config.toml — labeling info only,
 * nothing about individual model rates. Split from the price table since the
 * two have different audiences/lifetimes: rates are edited per model in
 * Settings → Pricing, this is set once and read by every dollar-sign screen.
 */
export interface BillingConfig {
  billing_mode: BillingMode;
  monthly_fee_usd?: number;
}

export const DEFAULT_BILLING: BillingConfig = { billing_mode: 'api' };

/**
 * `[budgets]` from config.toml — soft spending ceilings.
 *
 * Every ceiling is off by default; `rate_alerts` is on by default since it
 * compares a session to its own baseline, needing no number from the user.
 * Nothing here stops or kills anything.
 *
 * An `undefined` check here would silently treat every unset ceiling as set.
 *
 * `projects` keys are absolute project *paths*, not names — two checkouts of
 * the same repo share a name, and `projects.path` is the unique column.
 */
export interface BudgetsConfig {
  session_usd: number | null;
  monthly_usd: number | null;
  daily_usd: number | null;
  projects: Record<string, number>;
  session_tokens: number | null;
  rate_alerts: boolean;
}

export const DEFAULT_BUDGETS: BudgetsConfig = {
  session_usd: null,
  monthly_usd: null,
  daily_usd: null,
  projects: {},
  session_tokens: null,
  rate_alerts: true,
};

export interface CostEstimate {
  usd: number;
  unpriced_sessions: number;
  unmeasured_sessions: number;
  long_context_sessions: number;
  /**
   * Sessions whose model resolved to a price row **older** than the id names
   * (`claude-opus-4-5` landing on `claude-opus-4`'s rate). They are counted in
   * `usd`, so they never read as unpriced — this is the only signal that the
   * rate may be the wrong generation's. Optional so fixtures predating the
   * field still typecheck; treat absent as `0`.
   */
  stale_priced_sessions?: number;
}

/**
 * What ShibaTerm can actually do for one tool. The picker renders this so a tool's tradeoffs
 * (e.g. no authoritative status, no token counts) are visible before the choice, not
 * discovered afterwards.
 */
export interface ToolCapabilities {
  id: string;
  display_name: string;
  available: boolean;
  builtin: boolean;
  can_resume: boolean;
  can_fork: boolean;
  has_auto_accept: boolean;
  authoritative_state: boolean;
  tracks_usage: boolean;
  auto_titles: boolean;
  discoverable: boolean;
}

/**
 * What redaction will do to a document about to leave the machine. Counts only, never the
 * values — handing the renderer suspected-secret strings to display would leak a missed one.
 */
export interface RedactionReport {
  /** Values that matched a rule and will be replaced with `[redacted]`. */
  redacted: number;
  /**
   * Look like credentials by shape but matched no rule, so exported as-is —
   * the actionable number, since redaction isn't exhaustive.
   */
  suspected: number;
}

/** One line carrying a credential-shaped run. */
export interface SecretLocation {
  /** 1-based line number. The value is deliberately never carried. */
  line: number;
  /** `redacted`: a rule matched here. `suspected`: shape only, left in place. */
  kind: 'redacted' | 'suspected';
}

/**
 * Where one session's stored transcript holds credential-shaped runs, for the "secrets seen"
 * panel. Line numbers only, never the values — and deliberately not part of any export.
 */
export interface SessionSecretReport {
  redacted: number;
  suspected: number;
  locations: SecretLocation[];
}

/**
 * One thing a session did, at the moment it did it. `kind` is a plain string— unlike
 * `SessionActivity['kind']` (pattern-matched for an icon), this is only rendered as a label,
 * so an unrecognized event from a newer build still shows.
 */
export interface SessionEvent {
  kind: string;
  detail: string | null;
  /** SQLite `datetime('now')` text, in UTC. */
  at: string;
}

/** One commit that landed while a session was running. */
export interface GitCommit {
  sha: string;
  short_sha: string;
  subject: string;
  author: string;
  timestamp: string;
}

/** One file changed between a session's start commit and HEAD. */
export interface GitFileChange {
  path: string;
  /** `null` for a binary file — git reports no line counts for those. */
  insertions: number | null;
  deletions: number | null;
}

/** Everything the session git panel shows. */
export interface SessionGitContext {
  is_repo: boolean;
  current_branch: string | null;
  /** HEAD right now. With the session's recorded base this is the range it produced. */
  head: string | null;
  /** Worktree root. Every path git reports is relative to it. */
  repo_root: string | null;
  commits: GitCommit[];
  commits_truncated: boolean;
  files: GitFileChange[];
  files_truncated: boolean;
  /**
   * Why `files` is empty despite a recorded base commit (branch switch,
   * rebase, pre-capture session). Non-null means "no answer", not "nothing
   * changed", and the UI must say so.
   */
  diff_unavailable: string | null;
  dirty_files: string[];
  /** What the session spent. `null` (not `$0`) when it recorded no usage at all. */
  spend: SessionSpend | null;
}

/**
 * A session's estimated cost presented against what it produced.
 */
export interface SessionSpend {
  /** USD across every model the session used, or `null` when none was priced. Never partial. */
  usd: number | null;
  /** Commits attributable to the session's window. */
  commits: number;
  /**
   * `usd / commits`, only when `commits` is exactly 1 — nothing records which
   * tokens went to which commit, so a multi-commit average must not be
   * presented as if it came from here.
   */
  per_commit_usd: number | null;
  /** The per-model breakdown behind `usd`. A session can have used more than one. */
  by_model: ModelUsage[];
}

/** The patch a session produced. */
export interface SessionDiff {
  patch: string;
  /** Cut at the backend's size cap — the viewer says so, or a patch that stops mid-hunk reads as corrupt. */
  truncated: boolean;
}

/**
 * Outcome of reverting a session's commits. A refusal is a populated `refused`, not a thrown
 * error — a sentence the panel shows, naming something the user can fix.
 */
export interface RevertOutcome {
  reverted: number;
  refused: string | null;
}

export interface SupportingTerminal {
  id: number;
  session_id: number;
  pty_key: string;
  label: string;
  created_at: string;
}

/** A shell tab's foreground job, from `get_terminal_foreground_jobs`. */
export interface TerminalForegroundJob {
  terminal_id: number;
  command: string;
}

/** A live PTY's output-path counters, from `get_pty_diagnostics`. */
export interface PtyDiagnostics {
  session_id: number;
  bytes_read: number;
  bytes_emitted: number;
  bytes_dropped: number;
  drops: number;
  resyncs: number;
  outstanding_credit: number;
  credit_limit: number;
  held_bytes: number;
  held_limit: number;
  resync_pending: boolean;
}

export type TabId = number; // positive = session_id, negative = -terminal_id for shells

export type Selection =
  | { kind: 'none' }
  | { kind: 'project'; id: number }
  | { kind: 'session'; id: number }
  | { kind: 'terminal'; id: number };

export interface UiColorOverrides {
  bg_deep: string | null;
  bg_bar: string | null;
  bg_surface: string | null;
  bg_main: string | null;
  border: string | null;
  control_surface: string | null;
  text_primary: string | null;
  text_secondary: string | null;
  text_muted: string | null;
  text_dim: string | null;
  accent_primary: string | null;
  accent_selected: string | null;
  hover_bg: string | null;
  hover_text: string | null;
  status_waiting: string | null;
  status_info: string | null;
  status_favorite: string | null;
  status_error: string | null;
  status_inactive: string | null;
}

export type UiColorKey = keyof UiColorOverrides;

export const UI_COLOR_KEYS: UiColorKey[] = [
  'bg_deep',
  'bg_bar',
  'bg_surface',
  'bg_main',
  'border',
  'control_surface',
  'text_primary',
  'text_secondary',
  'text_muted',
  'text_dim',
  'accent_primary',
  'accent_selected',
  'hover_bg',
  'hover_text',
  'status_waiting',
  'status_info',
  'status_favorite',
  'status_error',
  'status_inactive',
];

export const DEFAULT_UI_COLOR_OVERRIDES: UiColorOverrides = {
  bg_deep: null,
  bg_bar: null,
  bg_surface: null,
  bg_main: null,
  border: null,
  control_surface: null,
  text_primary: null,
  text_secondary: null,
  text_muted: null,
  text_dim: null,
  accent_primary: null,
  accent_selected: null,
  hover_bg: null,
  hover_text: null,
  status_waiting: null,
  status_info: null,
  status_favorite: null,
  status_error: null,
  status_inactive: null,
};

export interface AppearanceConfig {
  font_family: string;
  font_size: number;
  ui_font_size: number;
  cursor_style: 'block' | 'bar' | 'underline';
  cursor_blink: boolean;
  terminal_theme: string;
  ui_theme: string;
  scrollback_lines: number;
  ui_colors: UiColorOverrides;
  copy_on_select: boolean;
  normalize_on_copy: boolean;
  // True: Shift+Enter/Ctrl+J emit ESC+CR so AI CLIs treating CR/LF as "submit" insert a
  // literal newline instead.
  shift_enter_newline: boolean;
  // Live region of recent output for screen readers. Off by default — costs
  // a DOM write per row, the hot path on a terminal.
  screen_reader_mode: boolean;
  // Treat Option as Meta: Option+B sends ESC b (readline backward-word) instead of `∫`.
  option_as_meta: boolean;
  // xterm's foreground/background auto-adjust floor. A theme whose ANSI colour sits close to
  // its background is nudged toward the opposite until it clears this; 3 is the WCAG
  // large-text floor, and xterm's own default of 1 lets dim CLI output vanish.
  minimum_contrast_ratio: number;
  // IDs of one-shot UI hints the user has dismissed.
  dismissed_hints: string[];
}

export const DEFAULT_APPEARANCE: AppearanceConfig = {
  font_family: 'monospace',
  font_size: 13,
  ui_font_size: 13,
  cursor_style: 'block',
  cursor_blink: true,
  terminal_theme: 'Dark',
  ui_theme: 'Navy',
  scrollback_lines: 10000,
  ui_colors: DEFAULT_UI_COLOR_OVERRIDES,
  copy_on_select: true,
  normalize_on_copy: true,
  shift_enter_newline: true,
  screen_reader_mode: false,
  option_as_meta: false,
  // Matches `TERMINAL_MIN_CONTRAST_RATIO` in `lib/terminalInstance.ts` — that
  // constant is the fallback for a config loaded before this field existed.
  minimum_contrast_ratio: 3,
  dismissed_hints: [],
};

export interface SidebarConfig {
  width_percent: number;
}

export const DEFAULT_SIDEBAR: SidebarConfig = {
  width_percent: 20,
};

/**
 * Mirrors `config::loader::TranscriptsConfig`. `enabled` is the global default
 * a project's `transcripts_enabled` override falls back to; `max_bytes` is the
 * per-session ring cap and takes effect on the next launch.
 */
export interface TranscriptsConfig {
  enabled: boolean;
  max_bytes: number;
  /**
   * Age past which a transcript is swept at launch, or null for "keep
   * everything" (default). `max_bytes` bounds one transcript; this bounds
   * how many there are. Read-only here, hand-set in `config.toml` — an
   * editable control would put silent history deletion behind one click.
   */
  retain_days: number | null;
}

// Ends the process behind an unused session, keeping its tab resumable. Off unless a threshold
// is set.
export interface DormancyConfig {
  /** Minutes idle before reaping. `null` disables it; `0` is refused, not obeyed. */
  end_idle_sessions_after_mins: number | null;
}

export const DEFAULT_DORMANCY: DormancyConfig = {
  end_idle_sessions_after_mins: null,
};

// Whether the renderer may ask the one origin in the CSP, at most once a day, whether a newer
// release exists. Downloads nothing; see `src/lib/updateCheck.ts`.
export interface UpdatesConfig {
  check_enabled: boolean;
}

export const DEFAULT_UPDATES: UpdatesConfig = {
  check_enabled: true,
};

export const DEFAULT_TRANSCRIPTS: TranscriptsConfig = {
  enabled: true,
  // Placeholder until `get_config` answers at startup; backend is authoritative.
  max_bytes: 1024 * 1024,
  retain_days: null,
};

export interface NotificationsConfig {
  enabled: boolean;
  notify_on_finish: boolean;
  notify_on_waiting: boolean;
  idle_threshold_secs: number;
  cooldown_secs: number;
  // Seconds a session must hold Waiting before firing; 0 notifies on
  // transition. Mirrored here (not just config-file) because
  // `save_notifications` writes the whole object back, so an omitted field
  // resets to default on the next save.
  waiting_dwell_secs: number;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  // Minutes an Active session may go without a transcript write before it is
  // marked stuck; 0 turns the indicator off.
  stuck_after_mins: number;
  notify_on_stuck: boolean;
}

export const DEFAULT_NOTIFICATIONS: NotificationsConfig = {
  enabled: true,
  notify_on_finish: true,
  notify_on_waiting: true,
  idle_threshold_secs: 10,
  cooldown_secs: 60,
  waiting_dwell_secs: 5,
  quiet_hours_start: null,
  quiet_hours_end: null,
  stuck_after_mins: 10,
  notify_on_stuck: false,
};

// `enabled` toggles the startup scan that imports externally-launched AI tool sessions from
// each tool's on-disk store.
export interface SessionDiscoveryConfig {
  enabled: boolean;
  purge_bench_projects: boolean;
  ignore_path_components: string[];
}

export const DEFAULT_SESSION_DISCOVERY: SessionDiscoveryConfig = {
  enabled: true,
  purge_bench_projects: false,
  ignore_path_components: ['bench'],
};

export type NotificationPermissionState = 'default' | 'granted' | 'denied';

/**
 * `budget`: a `[budgets]` ceiling was crossed. The only kind the user opted into by editing a
 * file, so it doesn't auto-dismiss — see `shouldAutoDismiss`.
 */
export type InAppNotificationKind =
  | 'waiting'
  | 'finished'
  | 'error'
  | 'copied'
  | 'budget'
  | 'approval'
  | 'stuck'
  // Transcript store has grown untrimmed. Own kind, not 'error' — nothing's
  // broken, and the distinction keeps the sticky-banner rule readable.
  | 'storage'
  // Something the app did on the user's behalf that they'd otherwise only infer from the
  // screen — e.g. a resume that had to start a fresh conversation.
  | 'info';

/**
 * What `resume_session` did beyond succeeding.
 */
export interface ResumeOutcome {
  /**
   * The session's stored conversation is gone from the tool's own store, so
   * the resume started a fresh conversation with the same tool.
   */
  lost_conversation: boolean;
}

/**
 * What `get_fork_lineage` returns.
 */
export interface ForkLineage {
  parent: Session | null;
  children: Session[];
}

export interface AppNotificationPayload {
  kind: InAppNotificationKind;
  title: string;
  body: string;
  // Populated by backend-originated (waiting/finished) notifications so the
  // banner can route back to the session; frontend errors leave them null/0.
  session_id?: number;
  pane_id?: number | null;
}

/**
 * A remedy beyond "dismiss", as a tag not a closure: notifications are
 * Zustand state, and a stored function would be non-serialisable. App.tsx
 * maps the tag to a handler at render time.
 */
export type InAppNotificationAction =
  | 'wake-monitor'
  | 'open-digest'
  | 'open-storage-settings'
  | 'open-budget-settings'
  | 'reveal-config';

export interface InAppNotification extends AppNotificationPayload {
  id: number;
  // Frontend-originated only — backend `app_notification` payloads never carry one.
  action?: InAppNotificationAction;
  /** Stays until removed by code (progress). */
  persistent?: boolean;
  /** Wall-clock ms when it arrived. Drives the "3m ago" column in history. */
  at: number;
}

// `kind` is forwarded for future telemetry; the click handler routes solely on `session_id`.
export interface NotificationClickedPayload {
  session_id: number;
  kind: string;
}

/** Mirrors `commands::storage::StorageStats`. Sizes are bytes on disk. */
export interface StorageStats {
  database_bytes: number;
  transcript_bytes: number;
  transcript_count: number;
  // Per-launch log files, which hold the same raw terminal output transcripts
  // do. Unlike everything else here they are swept automatically, so the count
  // is what shows the retention is working.
  log_bytes: number;
  log_count: number;
  session_count: number;
  project_count: number;
  // Five-minute usage-sample rows — what a compaction shrinks.
  sample_count: number;
  // ISO-8601, or null when there are no sessions at all.
  oldest_session_at: string | null;
  // Reported, not hardcoded here, so the Storage panel's number can't drift
  // from the cap `list_sessions` actually applies.
  session_history_limit: number;
  // Per-response ledger rows — the one table that grows with responses rather
  // than sessions, so its count is what shows the ledger is being pruned.
  response_usage_count: number;
}

/** Mirrors `commands::storage::PurgeSummary` — what a purge would (or did) remove. */
export interface PurgeSummary {
  sessions: number;
  transcripts: number;
  transcript_bytes: number;
  // Ledger rows that go with the purged sessions. Counted here because a purge
  // that removed the sessions and left their responses behind would keep the
  // biggest table in the database at its old size.
  response_usage: number;
}

/** Mirrors `commands::storage::CompactSummary` — what a sample compaction folded away. */
export interface CompactSummary {
  samples_before: number;
  samples_after: number;
  removed: number;
}

/** Mirrors `shibaterm_core::discovery::ScanStats` — what the last discovery scan cost. */
export interface DiscoveryScanStats {
  duration_ms: number;
  imported: number;
  failed: number;
  filtered: number;
  // Files skipped because their byte length was unchanged since the last parse.
  skipped: number;
  tracked_files: number;
  banked_tokens: number;
}

export interface RecentProjectEntry {
  project: Project;
  latest_session: Session;
  last_active_at: string; // ISO-8601 timestamp
}

/** One matching line inside a stored transcript. Mirrors `TranscriptSnippet`. */
export interface TranscriptSnippet {
  /** 1-based line number within the rendered transcript. */
  line: number;
  text: string;
}

/**
 * One session whose transcript matched a search. `match_count` can exceed `snippets.length` —
 * the backend caps snippets per session.
 */
export interface TranscriptSearchHit {
  session_id: number;
  project_id: number;
  project_name: string;
  tool: Tool;
  title: string | null;
  started_at: string;
  match_count: number;
  snippets: TranscriptSnippet[];
}

/**
 * A session identified rather than searched — enough to name it in a list and open it, and
 * nothing more.
 *
 * Deliberately not a `Session`: a `tag:` lookup reaches back past any recency
 * window, and shipping the full row for a hundred of them would carry token
 * counters and git context nothing on screen reads.
 */
export interface SessionLabel {
  id: number;
  project_id: number;
  project_name: string;
  tool: Tool;
  title: string | null;
  started_at: string;
}

/**
 * One matching conversation turn. Sibling of {@link TranscriptSearchHit}: a transcript hit
 * means "this text was printed", a conversation hit means "this was said or edited" — only the
 * latter can name a path a session *touched* rather than echoed.
 */
export interface ConversationHit {
  session_id: number;
  project_id: number;
  project_name: string;
  tool: Tool;
  title: string | null;
  started_at: string;
  /** Position within the session, so hits from one session read in order. */
  seq: number;
  /** `'user'`, `'assistant'` or `'tool'`. */
  role: string;
  /** The agent tool a `'tool'` turn invoked, verbatim — an MCP server's name included. */
  tool_name: string | null;
  /** The file the turn targeted, when it named one. */
  file_path: string | null;
  body: string;
}

/**
 * Result of a conversation search.
 */
export interface ConversationSearchResult {
  hits: ConversationHit[];
  /**
   * False when the index could not be opened this run. Own field, not an
   * empty `hits` — "nothing matched" and "can't search" lead to different
   * actions, the same distinction {@link CostEstimate} draws.
   */
  available: boolean;
}

/**
 * What a session's tool is doing right now, parsed from its own JSONL. Distinct from the
 * scraped progress line: comes from the record the tool writes, not the spinner it paints, so
 * it survives the spinner stopping.
 */
export interface SessionActivity {
  kind: 'thinking' | 'running_tool' | 'awaiting_input';
  /** The tool being run, or the last thing the assistant said. */
  detail: string | null;
}

/** Context used by a session's newest response; `context_window` only when configured. */
export interface SessionContext {
  tokens: number;
  context_window?: number;
}

/**
 * Outcome of a bulk transcript export. `skipped` isn't a failure count — a discovery-imported
 * session, or one run with recording off, legitimately has no transcript to export.
 */
export interface BulkExportSummary {
  path: string;
  exported: number;
  skipped: number;
  truncated: boolean;
}

export interface ToolUsage {
  tool: Tool;
  sessions: number;
  /** Mean duration of *finished* sessions; null when none have finished. */
  avg_duration_secs: number | null;
  /** Tokens across every session run with this tool, live ones included. */
  usage: TokenTotals;
}

/** `week_start` is the week's Monday. */
export interface WeekActivity {
  week_start: string;
  sessions: number;
}

/**
 * Aggregate session statistics, computed by the backend straight from the `sessions` table.
 */
export interface SessionMetrics {
  total: number;
  live: number;
  ended: number;
  crashed: number;
  avg_duration_secs: number | null;
  total_duration_secs: number;
  by_tool: ToolUsage[];
  /** Last 8 calendar weeks, oldest first, including weeks with no sessions. */
  by_week: WeekActivity[];
  /** Tokens across every session in scope, live ones included. */
  usage: TokenTotals;
  /** Estimated spend, plus how many sessions the price table could not cover. */
  cost: CostEstimate;
}

/**
 * Sessions and tokens on one local calendar day. `day` is in the *renderer's* zone, not UTC —
 * a chart whose last bar says "today" has to mean the user's today.
 */
export interface DayActivity {
  /** `YYYY-MM-DD`. */
  day: string;
  sessions: number;
  usage: TokenTotals;
  /**
   * Sessions that crashed this day. On the day bucket, not its own series —
   * a crash count is only readable against the session count beside it.
   */
  crashed: number;
  /**
   * Share of this day's input tokens served from cache: `cached / (cached +
   * input)`. `null` is an undefined ratio (no input banked that day), not
   * "cache never hit".
   */
  cache_hit_rate: number | null;
  /**
   * Net USD caching saved this day. `null` when any model used that day has no
   * price row — a partial total would read as complete.
   */
  cache_savings_usd: number | null;
}

/** Time spent in one session state across a window. Mirrors `StateDuration`. */
export interface StateDuration {
  /** The `session_events.kind` value, verbatim — an open string. */
  state: string;
  seconds: number;
}

/** How many times one agent tool was called. Mirrors `AgentToolCalls`. */
export interface AgentToolCalls {
  /** The tool's own name, verbatim — an MCP server's included. */
  name: string;
  calls: number;
}

/** What one project spent in one week. */
export interface ProjectWeekUsage {
  project_id: number;
  name: string;
  /** `YYYY-MM-DD` of the week's Monday. */
  week_start: string;
  sessions: number;
  usage: TokenTotals;
  cost: CostEstimate;
}

/**
 * Tokens for one model id, unpriced. The raw form before the pricing pass turns it into a
 * {@link ModelSpend}; reaches the frontend on `SessionSpend.by_model` as the breakdown behind
 * that single dollar figure. `model` is `null` for the unattributed bucket — tokens a tool
 * reported without naming a model, still real and counted.
 */
export interface ModelUsage {
  model: string | null;
  sessions: number;
  usage: TokenTotals;
}

/**
 * What a ledger's token volume would have cost pooled at a different model's rates.
 * `current_usd` and `reprice_usd` can never disagree with `delta_usd` — the backend computes
 * all three from one pooling pass.
 */
export interface RepricedEstimate {
  current_usd: number;
  reprice_usd: number;
  delta_usd: number;
}

/**
 * Tokens and money for one model id.
 *
 * A non-zero `cost.unpriced_sessions` on a bucket means the table has no entry
 * for this model, which the view renders as "—" rather than "$0.00".
 */
export interface ModelSpend {
  model: string | null;
  sessions: number;
  usage: TokenTotals;
  cost: CostEstimate;
  /**
   * Share of input tokens served from cache: `cached / (cached + input)`.
   * `null` is an undefined ratio (no cached or fresh input tokens at all),
   * not "cache never hit".
   */
  cache_hit_rate: number | null;
  /**
   * Net USD caching saved: cache reads discounted off the input rate, minus
   * the premium paid to write them. Can be negative — a cache written but
   * never re-read costs more than plain input would have. `null` when the
   * model has no price row, same honesty contract as `cost.usd`.
   */
  cache_savings_usd: number | null;
}

/**
 * Tokens and money for one git branch across the window, priced. `cost.usd` is spend *for the
 * branch* — the renderer divides by `sessions` itself for a per-session average, and must
 * label that "avg", never "per commit": nothing here records which tokens went to which
 * commit.
 */
export interface BranchCost {
  branch: string;
  sessions: number;
  usage: TokenTotals;
  cost: CostEstimate;
}

/**
 * What one project spent against what it shipped. The join of a project's window spend with
 * the commits and changed lines git reports for the same range. The two ratios are `null`
 * until there are enough data points to average over; the UI shows the counts and says why
 * rather than printing a ratio built on one or two commits.
 */
export interface ProjectOutcome {
  project_id: number;
  name: string;
  sessions: number;
  commits: number;
  changed_lines: number;
  /** True when the file list hit its cap, so `changed_lines` is a floor. */
  files_truncated: boolean;
  usage: TokenTotals;
  cost: CostEstimate;
  /** `cost.usd / commits`, or `null` when there are too few commits to average. */
  usd_per_commit: number | null;
  /** `usage.total() / changed_lines`, or `null` when there is no basis for it. */
  tokens_per_changed_line: number | null;
}

/**
 * One `session_usage_samples` bucket, priced. `bucket_start` is a 5-minute wall-clock bucket,
 * not a turn — render it as a time, never "turn N".
 */
export interface PricedUsageBucket {
  bucket_start: number;
  spend: ModelSpend;
}

/**
 * How long the agent worked before handing the first turn back. `unmeasured_sessions` carries
 * the same honesty contract as `CostEstimate` — only authoritative-state tools record the
 * transitions this is measured from.
 */
export interface FirstResponse {
  samples: number;
  median_secs: number | null;
  p90_secs: number | null;
  unmeasured_sessions: number;
}

/**
 * Sessions with a known success/failure outcome. A session's outcome is known when it `ended`
 * with a recorded `exit_code`, or `crashed` (which counts as `failed` regardless of
 * `exit_code`, since a crash loses the process before it can report one). An `ended` session
 * with a `null` exit_code is `unmeasured` — counted on neither side, same "unmeasured is not
 * zero" rule as `CostEstimate`.
 */
export interface FailureCounts {
  ok: number;
  failed: number;
  unmeasured: number;
}

/**
 * {@link FailureCounts} for the whole window, and again for sessions that ran with
 * `auto_accept` on.
 */
export interface FailureBreakdown {
  overall: FailureCounts;
  auto_accept: FailureCounts;
}

/**
 * Activity and spend over time for one date range. Totals deliberately repeat what `Digest`
 * reports for the same window (same rows, same pricing pass).
 */
export interface ActivityTrends {
  /** RFC3339, as sent. */
  since: string;
  until: string;
  /** Contiguous, oldest first, including days with no sessions. */
  by_day: DayActivity[];
  /** Sparse: only (project, week) pairs that had sessions. */
  by_project_week: ProjectWeekUsage[];
  /** Most tokens first. */
  by_model: ModelSpend[];
  /** Most tokens first. Empty when no session in the window recorded a git branch. */
  by_branch: BranchCost[];
  /** Spend against what each project shipped. Empty when no project had a worktree. */
  by_project_outcome: ProjectOutcome[];
  first_response: FirstResponse;
  /**
   * Seconds in each session state, longest first — the waiting-vs-working
   * ratio, which says whether the unattended tooling is earning its keep.
   */
  by_state: StateDuration[];
  /**
   * Agent tools called, most-called first. Empty when the conversation index
   * is unavailable — a different fact from "no tools were called".
   */
  by_agent_tool: AgentToolCalls[];
  /** Non-zero exit codes and crashes vs. sessions with a known outcome — overall, and for `auto_accept` sessions. */
  failures: FailureBreakdown;
  sessions: number;
  usage: TokenTotals;
  cost: CostEstimate;
}

/**
 * One project's row in a digest. `is_repo` distinguishes "nothing landed" from "not a
 * worktree" for an empty commit list — the UI has to say which.
 */
export interface DigestProject {
  project_id: number;
  name: string;
  path: string;
  sessions: number;
  ended: number;
  crashed: number;
  live: number;
  total_duration_secs: number;
  tools: Tool[];
  usage: TokenTotals;
  cost: CostEstimate;
  /** The project's per-model token split, unpriced — the input to repricing. */
  by_model: ModelUsage[];
  is_repo: boolean;
  commits: GitCommit[];
  commits_truncated: boolean;
  files: GitFileChange[];
  files_truncated: boolean;
}

/**
 * What happened between two dates, grouped by project. Totals are summed from `projects` on
 * the backend, not re-derived, so header and rows can't disagree.
 */
export interface Digest {
  /** RFC3339, as sent. */
  since: string;
  until: string;
  sessions: number;
  crashed: number;
  total_duration_secs: number;
  usage: TokenTotals;
  cost: CostEstimate;
  /**
   * How the user is billed, deciding what `cost` may be *called*. Carried on
   * the digest, not read from config here, so panel and exported Markdown
   * can't label the same number two ways.
   */
  billing_mode: BillingMode;
  /** The monthly plan fee, when configured. Absent under API billing. */
  monthly_fee_usd?: number;
  projects: DigestProject[];
}

// Mirrors `host::commands::backup::ImportFileInfo`.
export interface ImportFileInfo {
  /** Ties the later calls to the content this describes. */
  sha256: string;
  shibaterm_export_version: number;
  exported_at: string;
  schema_version: number;
  projects: number;
  favorites: number;
  sessions: number;
  terminals: number;
}

// Mirrors `config::loader::ConfigMergeReport`. What either import mode would
// do to the local config: `tool_conflicts` is a collision with a *local
// custom* tool id, which the user should see before Replace takes it.
// `skipped_builtin_overrides` is different — neither mode ever takes a
// declaration under a built-in id, so this is informational, not a choice.
export interface ConfigMergeReport {
  added: string[];
  kept_local: string[];
  tool_conflicts: string[];
  // `"id (exe arg arg …)"` for every `[[ai_tools]]` declaration the envelope
  // carries, collisions included — a *new* tool id is taken by Merge
  // silently, and it names a program the app will spawn.
  tools_declared: string[];
  // Declared entries whose id names a built-in; always refused.
  skipped_builtin_overrides: string[];
  // Every setting this import would loosen relative to the live config — the
  // reading a restored backup can change silently. Mode-aware: Merge only
  // takes the collection sections, so a scalar permission cannot loosen under
  // it; Replace takes the envelope's config wholesale.
  loosened: string[];
}

export interface ImportSummary {
  projects_added: number;
  favorites_added: number;
  sessions_added: number;
  supporting_terminals_added: number;
  mode_used: string;
  // Where a Replace import wrote the pre-import snapshot of the local install,
  // so it can be restored. `null` for Merge or when the snapshot could not be
  // written.
  pre_import_backup: string | null;
}

// Mirrors `commands::integrations::CompanionBinary`. `path` null means
// unbuilt/not-on-PATH — Integrations settings shows build instructions then.
export interface CompanionBinary {
  name: string;
  path: string | null;
}

// Mirrors `commands::integrations::Integrations`.
export interface Integrations {
  mcp: CompanionBinary;
  cli: CompanionBinary;
}

// Mirrors `commands::integrations::ClaudeHooksStatus`.
export interface ClaudeHooksStatus {
  settings_path: string;
  command: string | null;
  status: 'installed' | 'outdated' | 'not_installed' | null;
  error: string | null;
}

// Mirrors `shibaterm_core::config::budgets::BudgetForecast`.
export type BudgetForecast =
  | { kind: 'WillCross'; days_from_now: number }
  | { kind: 'AlreadyOver' }
  | { kind: 'NoBurn' }
  | { kind: 'NoBudget' };

// Mirrors `commands::budgets::BudgetMeter`.
export interface BudgetMeter {
  limit_usd: number;
  spent_usd: number;
  // Sessions whose model has no published rate. Carried, not dropped — a
  // meter that omits them reads as "40%" when the true figure is unknown.
  unpriced_sessions: number;
  forecast: BudgetForecast;
}

// Mirrors `commands::budgets::BudgetStatus`. A `null` meter means the
// ceiling isn't configured — readout absent, not drawn against an invented limit.
export interface BudgetStatus {
  daily: BudgetMeter | null;
  monthly: BudgetMeter | null;
  unconfigured: boolean;
}

/**
 * One of Codex's two plan rate-limit windows. `used_percent` is 0-100 as Codex reports it (not
 * a 0-1 fraction); `resets_at` is a Unix timestamp in **seconds**, or `null` when the event
 * carried none.
 */
export interface RateLimitWindow {
  used_percent: number;
  window_minutes: number;
  resets_at: number | null;
}

/**
 * The plan rate-limit windows a Codex `token_count` event reports. A subscriber's real budget
 * is here, not in a dollar figure — the price table's numbers are list-price equivalents, not
 * what the plan bills.
 */
export interface RateLimits {
  primary: RateLimitWindow | null;
  secondary: RateLimitWindow | null;
}

/**
 * One `[[ai_tools]]` declaration. `exe` is a bare program name resolved through `PATH`, never
 * a path — a separator in it could point at an arbitrary file, so `tool_registry::validate`
 * enforces this.
 */
export interface ToolSpec {
  id: string;
  display_name: string;
  exe: string;
  /** Flags between `exe` and the resume id. Empty = this tool cannot resume. */
  resume_args: string[];
  /** `--resume=<id>` style rather than a separate token. */
  resume_id_inline: boolean;
  /** `null` = this tool has no auto-accept concept, which is not "off". */
  auto_accept_flag: string | null;
  /** Flags naming the id of a brand-new conversation. Empty = it names its own. */
  new_session_args: string[];
  /** Flags that turn a resume into a branch. Empty = it cannot fork. */
  fork_args: string[];
  /** Flags that set a display name in the tool's own UI, e.g. `["--name"]`. */
  name_args: string[];
  /** Flags appended to every launch of this tool, regardless of branch. */
  extra_args: string[];
  /**
   * Where this declaration came from. `"import"` marks a tool a settings
   * import installed, whose argv the first launch shows before it runs. Absent
   * for a built-in or a hand-declared tool.
   */
  source?: string;
}

/**
 * One saved `ssh` target. `host` still goes through the backend's `validate_host` on its way
 * to argv — this type carries no exemption from that.
 */
export interface RemoteHostProfile {
  nickname: string;
  host: string;
  default_cwd: string | null;
}

export interface TerminalsConfig {
  max_live: number;
}

export const DEFAULT_TERMINALS: TerminalsConfig = { max_live: 64 };

export type Osc52ClipboardPolicy = 'off' | 'ask' | 'allow';

export type MultilinePastePolicy = 'always' | 'unbracketed' | 'never';

/**
 * What PTY output (attacker-influenced) may do outside the pane: write the clipboard, open a
 * terminal link via the OS.
 */
export interface TerminalPermissionsConfig {
  osc52_clipboard: Osc52ClipboardPolicy;
  osc8_links_enabled: boolean;
  allow_file_links: boolean;
  /**
   * Whether a multi-line paste is confirmed first. `unbracketed` only asks
   * where the program never enabled bracketed paste, which is the case an
   * interior newline actually runs as a command.
   */
  confirm_multiline_paste: MultilinePastePolicy;
}

export const DEFAULT_TERMINAL_PERMISSIONS: TerminalPermissionsConfig = {
  osc52_clipboard: 'ask',
  osc8_links_enabled: true,
  allow_file_links: false,
  confirm_multiline_paste: 'unbracketed',
};

/**
 * One process a remote host reported as already working in a directory.
 * Mirrors `remote::RemoteProcess`. The command line comes from another
 * machine and is stripped of control characters before it gets here.
 */
export interface RemoteProcess {
  pid: number;
  command: string;
}
