import { describe, it, expect } from 'vitest';
import { explainToolSpawnError } from './toolErrors';

describe('explainToolSpawnError', () => {
  it('rewrites ENOENT-shaped errors into an actionable hint', () => {
    const raw = 'Failed to spawn: No such file or directory (os error 2)';
    const out = explainToolSpawnError('claude', raw);
    expect(out).toContain('claude not found on your PATH');
    expect(out).toContain('which claude');
  });

  // The id is not the executable: Claude Code launches as `claude`, so
  // `which claude-code` fails on a working install and sends the user the
  // wrong way.
  it('names the binary, not the tool id', () => {
    expect(
      explainToolSpawnError('claude-code', new Error('No such file or directory (os error 2)')),
    ).toContain('`which claude`');
  });

  it('matches `command not found`', () => {
    const out = explainToolSpawnError('codex', 'codex: command not found');
    expect(out).toContain('codex not found on your PATH');
  });

  it('matches the Windows missing-file phrasing', () => {
    const out = explainToolSpawnError(
      'claude',
      'The system cannot find the file specified. (os error 2)',
    );
    expect(out).toContain('claude not found on your PATH');
  });

  it('passes unrelated errors through untouched', () => {
    const raw = 'permission denied while writing to /var/log';
    const out = explainToolSpawnError('claude', raw);
    expect(out).toBe(raw);
  });

  it('handles Error objects', () => {
    const err = new Error('ENOENT: no such file or directory');
    expect(explainToolSpawnError('opencode', err)).toContain('opencode not found on your PATH');
  });

  it('uses the typed tool field on structured ToolNotFound errors', () => {
    // The backend reports the canonical exe name in `tool`, which may differ
    // from the human-facing label the caller passes as `toolName`. We must
    // surface what the backend actually tried to spawn.
    const structured = {
      kind: 'tool_not_found' as const,
      details: { tool: 'claude' },
    };
    const out = explainToolSpawnError('Claude Code', structured);
    expect(out).toContain('claude not found on your PATH');
    expect(out).toContain('which claude');
  });
});
