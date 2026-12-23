import { describe, it, expect } from 'vitest';
import { formatError, isShibatermError, type ShibatermError } from './errors';

describe('isShibatermError', () => {
  it('accepts every documented variant', () => {
    const variants: ShibatermError[] = [
      { kind: 'tool_not_found', details: { tool: 'claude' } },
      { kind: 'database', details: { message: 'busy' } },
      { kind: 'io', details: { path: '/tmp/x', message: 'boom' } },
      { kind: 'io', details: { path: null, message: 'boom' } },
      { kind: 'pty', details: { message: 'spawn' } },
      { kind: 'config', details: { message: 'bad toml' } },
      { kind: 'path_rejected', details: { reason: 'must be under home' } },
      { kind: 'backup_format', details: { message: 'v999' } },
      { kind: 'not_found', details: { resource: 'session' } },
      { kind: 'invalid_resume_id', details: { id: '--flag', reason: 'bad' } },
      { kind: 'other', details: { message: 'misc' } },
    ];
    for (const v of variants) {
      expect(isShibatermError(v)).toBe(true);
    }
  });

  it('rejects plain strings', () => {
    expect(isShibatermError('some error')).toBe(false);
  });

  it('rejects JS Error objects', () => {
    expect(isShibatermError(new Error('boom'))).toBe(false);
  });

  it('rejects null and undefined', () => {
    expect(isShibatermError(null)).toBe(false);
    expect(isShibatermError(undefined)).toBe(false);
  });

  it('rejects objects with unknown `kind`', () => {
    // An unknown kind would silently drop into `formatError`'s fallback.
    expect(isShibatermError({ kind: 'future_variant', details: {} })).toBe(false);
  });

  it('rejects objects missing `details`', () => {
    expect(isShibatermError({ kind: 'database' })).toBe(false);
  });

  it('rejects objects whose `details` is not an object', () => {
    expect(isShibatermError({ kind: 'database', details: 'oops' })).toBe(false);
  });
});

describe('formatError', () => {
  it('formats tool_not_found with the tool name', () => {
    const out = formatError({
      kind: 'tool_not_found',
      details: { tool: 'claude' },
    } satisfies ShibatermError);
    expect(out).toContain('claude');
    expect(out.toLowerCase()).toContain('not found');
  });

  it('formats database with the message', () => {
    const out = formatError({
      kind: 'database',
      details: { message: 'busy' },
    } satisfies ShibatermError);
    expect(out).toContain('database');
    expect(out).toContain('busy');
  });

  it('formats io with path when present', () => {
    const out = formatError({
      kind: 'io',
      details: { path: '/tmp/x', message: 'ENOENT' },
    } satisfies ShibatermError);
    expect(out).toContain('/tmp/x');
    expect(out).toContain('ENOENT');
  });

  it('formats io without path when null', () => {
    const out = formatError({
      kind: 'io',
      details: { path: null, message: 'boom' },
    } satisfies ShibatermError);
    expect(out).toContain('boom');
    // The "io error at" prefix is reserved for the path-bearing form; the
    // null-path form must NOT pretend to know a path.
    expect(out).not.toContain('null');
  });

  it('formats pty with the message', () => {
    const out = formatError({
      kind: 'pty',
      details: { message: 'spawn failed' },
    } satisfies ShibatermError);
    expect(out).toContain('pty');
    expect(out).toContain('spawn failed');
  });

  it('formats config with the message', () => {
    const out = formatError({
      kind: 'config',
      details: { message: 'bad toml' },
    } satisfies ShibatermError);
    expect(out).toContain('config');
    expect(out).toContain('bad toml');
  });

  it('formats path_rejected with the reason', () => {
    const out = formatError({
      kind: 'path_rejected',
      details: { reason: 'must be under your home directory' },
    } satisfies ShibatermError);
    expect(out).toContain('must be under your home directory');
  });

  it('formats backup_format with the message', () => {
    const out = formatError({
      kind: 'backup_format',
      details: { message: 'v999 unsupported' },
    } satisfies ShibatermError);
    expect(out).toContain('backup');
    expect(out).toContain('v999 unsupported');
  });

  it('formats not_found with the resource name', () => {
    const out = formatError({
      kind: 'not_found',
      details: { resource: 'session' },
    } satisfies ShibatermError);
    expect(out).toContain('session');
    expect(out.toLowerCase()).toContain('not found');
  });

  it('formats invalid_resume_id with the reason', () => {
    const out = formatError({
      kind: 'invalid_resume_id',
      details: { id: '--dangerously-skip-permissions', reason: "may not begin with '-'" },
    } satisfies ShibatermError);
    expect(out.toLowerCase()).toContain('invalid resume id');
    expect(out).toContain("may not begin with '-'");
  });

  // Every known kind must say what to do, not just what broke — a raw
  // backend string with no remedy is the whole finding this covers.
  it('states a next step for every known kind but other', () => {
    const withNextStep = /\.\s\S|—\s\S/; // a sentence, or an em-dash clause, after the detail
    const variants: ShibatermError[] = [
      { kind: 'tool_not_found', details: { tool: 'claude' } },
      { kind: 'database', details: { message: 'busy' } },
      { kind: 'io', details: { path: '/tmp/x', message: 'boom' } },
      { kind: 'io', details: { path: null, message: 'boom' } },
      { kind: 'pty', details: { message: 'spawn' } },
      { kind: 'config', details: { message: 'bad toml' } },
      { kind: 'path_rejected', details: { reason: 'must be under home' } },
      { kind: 'backup_format', details: { message: 'v999' } },
      { kind: 'not_found', details: { resource: 'session' } },
      { kind: 'invalid_resume_id', details: { id: '--flag', reason: 'bad' } },
      { kind: 'terminal_limit_reached', details: { live: 64, limit: 64 } },
    ];
    for (const v of variants) {
      expect(formatError(v), v.kind).toMatch(withNextStep);
    }
  });

  it('formats other as the bare message', () => {
    const out = formatError({
      kind: 'other',
      details: { message: 'misc' },
    } satisfies ShibatermError);
    expect(out).toBe('misc');
  });

  it('falls back to the string itself for plain strings', () => {
    expect(formatError('plain error')).toBe('plain error');
  });

  it('falls back to .message for JS Error objects', () => {
    expect(formatError(new Error('legacy'))).toBe('legacy');
  });

  it('falls back to JSON for unrecognized objects', () => {
    const out = formatError({ random: 'shape' });
    expect(out).toContain('random');
    expect(out).toContain('shape');
  });

  it('handles null and undefined', () => {
    expect(formatError(null)).toBe('null');
    expect(formatError(undefined)).toBe('undefined');
  });
});
