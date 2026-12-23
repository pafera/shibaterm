import type { Tool, ToolSpec } from '../types';

/**
 * Canonical short ids for every tool ShibaTerm knows about. The order here is the order tools
 * appear in the New-Session picker.
 */
export const KNOWN_TOOLS = [
  'claude-code',
  'codex',
  'copilot',
  'opencode',
  'pi',
  'shibacode',
  'shell',
] as const;

export type KnownTool = (typeof KNOWN_TOOLS)[number];

/** Type guard: is `tool` one of the canonical short ids we recognize. */
export function isKnownTool(tool: string): tool is KnownTool {
  return (KNOWN_TOOLS as readonly string[]).includes(tool);
}

/** True for the bare-shell tool. Used as a sidebar / palette filter. */
export function isShell(tool: Tool): boolean {
  return tool === 'shell';
}

/**
 * Map from an AI CLI's command token to its canonical tool id. Keys are the
 * binary/script names each tool launches as; `gh copilot` is matched via the
 * "copilot" subcommand token.
 */
const AI_CLI_TOKENS: Record<string, KnownTool> = {
  claude: 'claude-code',
  codex: 'codex',
  copilot: 'copilot',
  opencode: 'opencode',
  pi: 'pi',
  shibacode: 'shibacode',
};

/**
 * The executable a tool id launches as (`claude-code` → `claude`); the id
 * itself when unknown. Display-only, for advice like "run `which …`".
 */
export function binaryForTool(tool: string): string {
  return Object.entries(AI_CLI_TOKENS).find(([, id]) => id === tool)?.[0] ?? tool;
}

/**
 * Detect a known AI CLI from a foreground command line (from
 * `terminal_active_process_updated`, e.g. "claude", "claude --resume", or a
 * node-wrapped "node /usr/local/bin/claude"). Returns the canonical tool id,
 * or null if unrecognized.
 *
 * Matches whole tokens split on whitespace/path separators, so a node-wrapped
 * launcher resolves via its script path while "vim"/"npm run dev" don't false-match.
 */
export function aiToolFromCommand(cmd: string | null | undefined): Tool | null {
  if (!cmd) return null;
  for (const token of cmd.toLowerCase().split(/[\s/\\]+/)) {
    const hit = AI_CLI_TOKENS[token];
    if (hit) return hit;
  }
  return null;
}

/**
 * The one visible label form for a session, shared by every list surface
 * (sidebar row, tab strip). Project name leads — sessions are overwhelmingly
 * the same tool, so the project is what distinguishes them, and leading with
 * it also means the tool name is what gets cut when a surface ellipsises.
 *
 * `projectName` is optional because it loads on its own IPC round trip: tabs
 * render before it lands and fall back to the bare tool name. Callers
 * needing a never-empty accessible name substitute their own "Unknown".
 */
export function sessionLabel(projectName: string | undefined, tool: Tool): string {
  const toolName = toolDisplayName(tool);
  return projectName ? `${projectName} — ${toolName}` : toolName;
}

/**
 * Human-readable name for a tool. Known tools get their display-cased form;
 * unknown/custom tools fall back to the raw string. Legacy DB rows with
 * mixed-case spellings (e.g. "claude") normalise to the canonical label.
 *
 * Display sites only — matching/search/aria-label code keeps the raw
 * `session.tool`.
 */
export function toolDisplayName(tool: Tool): string {
  switch (tool) {
    case 'claude-code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'copilot':
      return 'Copilot';
    case 'opencode':
      return 'OpenCode';
    case 'pi':
      return 'Pi';
    case 'shibacode':
      return 'ShibaCode';
    case 'shell':
      return 'Shell';
    default: {
      // Mirrors backend's case-insensitive From<&str> parse, so legacy DB
      // rows display correctly before being rewritten.
      const lower = tool.toLowerCase();
      switch (lower) {
        case 'claude':
        case 'claude code':
        case 'claude_code':
          return 'Claude Code';
        case 'openai codex':
        case 'openai-codex':
        case 'openai_codex':
          return 'Codex';
        case 'github copilot':
        case 'github-copilot':
        case 'github_copilot':
          return 'Copilot';
        default:
          return tool;
      }
    }
  }
}

/**
 * One line naming a declared tool's launch command, argv included.
 *
 * The security reading of a declared tool is its argv, not its id — a program
 * the app will spawn is what matters, so the row shows the command rather than
 * a name that could hide it.
 */
export function describeDeclaredTool(spec: ToolSpec): string {
  const args = [
    ...spec.resume_args,
    ...spec.new_session_args,
    ...spec.fork_args,
    ...spec.name_args,
    ...spec.extra_args,
  ];
  return args.length > 0 ? `${spec.exe} ${args.join(' ')}` : spec.exe;
}
