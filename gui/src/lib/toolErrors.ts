/**
 * Translate a backend spawn error into actionable text when the failure was
 * "executable not on PATH". Short-circuits on the structured
 * `ShibatermError::ToolNotFound` variant; falls back to substring matching
 * for PTY-spawn ENOENT and un-migrated `Result<_, String>` sites, so hint
 * text stays consistent either way. Kept separate from `notifications.ts`,
 * which pulls in the zustand store at module load.
 */
import { isShibatermError, formatError } from './errors';
import { binaryForTool } from './tool';

const ENOENT_SIGNATURES = [
  'No such file or directory',
  'ENOENT',
  'command not found',
  'executable file not found',
  // portable_pty wraps the std::io::Error and the lossless conversion through
  // Display includes the literal "(os error 2)" tail on Unix.
  '(os error 2)',
  // Windows: CreateProcess returns ERROR_FILE_NOT_FOUND = 2 with this text.
  'The system cannot find the file specified',
];

export function explainToolSpawnError(toolName: string, raw: unknown): string {
  // Typed tool field, not toolName — a name mismatch (e.g. "Claude Code" vs
  // "claude") shows what resolve_session actually tried.
  if (isShibatermError(raw) && raw.kind === 'tool_not_found') {
    const t = raw.details.tool;
    return `${t} not found on your PATH. Install it, or run \`which ${t}\` in your shell to verify it's available.`;
  }

  const text = formatError(raw);
  const looksLikeMissingBinary = ENOENT_SIGNATURES.some((sig) =>
    text.toLowerCase().includes(sig.toLowerCase()),
  );
  if (!looksLikeMissingBinary) return text;
  // The binary, not the tool id: Claude Code's is `claude`, so `which
  // claude-code` fails on a working install.
  const bin = binaryForTool(toolName);
  return `${toolName} not found on your PATH. Install it, or run \`which ${bin}\` in your shell to verify it's available.`;
}
