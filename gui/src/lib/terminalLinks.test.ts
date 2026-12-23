import { describe, expect, it } from 'vitest';
import { isSafeTerminalLink } from './terminalLinks';

describe('isSafeTerminalLink', () => {
  it('accepts http and https', () => {
    expect(isSafeTerminalLink('http://example.com')).toBe(true);
    expect(isSafeTerminalLink('https://example.com/path?q=1#frag')).toBe(true);
  });

  it('is case-insensitive on the scheme', () => {
    // `new URL()` lowercases the protocol, so `HTTPS://` must still pass —
    // guards against a future refactor that compares the raw prefix instead.
    expect(isSafeTerminalLink('HTTPS://example.com')).toBe(true);
  });

  it('rejects schemes the OS would dispatch to another application', () => {
    // The point of the guard: these are exactly what a widened matcher, or a
    // hand-crafted string in terminal output, could otherwise smuggle through
    // to openUrl() and out to the OS.
    expect(isSafeTerminalLink('file:///etc/passwd')).toBe(false);
    expect(isSafeTerminalLink('javascript:alert(1)')).toBe(false);
    expect(isSafeTerminalLink('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeTerminalLink('smb://attacker.example/share')).toBe(false);
    expect(isSafeTerminalLink('vscode://file/etc/passwd')).toBe(false);
  });

  it('rejects strings that are not absolute URLs', () => {
    expect(isSafeTerminalLink('')).toBe(false);
    expect(isSafeTerminalLink('example.com')).toBe(false);
    expect(isSafeTerminalLink('/usr/local/bin/fish')).toBe(false);
  });

  it('accepts file: only when allowFile is set, and nothing else it rejected', () => {
    expect(isSafeTerminalLink('file:///etc/passwd', { allowFile: true })).toBe(true);
    expect(isSafeTerminalLink('file:///etc/passwd', { allowFile: false })).toBe(false);
    expect(isSafeTerminalLink('file:///etc/passwd')).toBe(false);
    expect(isSafeTerminalLink('javascript:alert(1)', { allowFile: true })).toBe(false);
  });
});
