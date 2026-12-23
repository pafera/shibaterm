import { describe, it, expect } from 'vitest';
import { autoAcceptGrant, describeAutoAccept } from './autoAccept';

describe('autoAcceptGrant', () => {
  it('names the exact flag each tool receives', () => {
    // The flag strings are the whole point of the confirmation dialog and the tab badge tooltip —
    // a paraphrase would defeat the purpose.
    expect(autoAcceptGrant('claude-code')).toEqual({
      kind: 'flag',
      text: '--dangerously-skip-permissions',
    });
    expect(autoAcceptGrant('copilot')).toEqual({ kind: 'flag', text: '--allow-all-tools' });
    expect(autoAcceptGrant('codex')).toEqual({
      kind: 'flag',
      text: '--dangerously-bypass-approvals-and-sandbox',
    });
  });

  it('reports opencode as an environment variable, not a flag', () => {
    // opencode has no CLI switch. Rendering it as an appended argument would be a lie.
    expect(autoAcceptGrant('opencode')).toEqual({
      kind: 'env',
      text: 'OPENCODE_PERMISSION={"*":"allow"}',
    });
  });

  it('returns null for tools with no auto-accept concept', () => {
    for (const tool of ['shell', 'pi', 'shibacode', 'some-custom-cli']) {
      expect(autoAcceptGrant(tool)).toBeNull();
    }
  });

  it('accepts display spellings as well as tool ids', () => {
    expect(autoAcceptGrant('Claude Code')?.text).toBe('--dangerously-skip-permissions');
    expect(autoAcceptGrant('CODEX')?.text).toBe('--dangerously-bypass-approvals-and-sandbox');
  });
});

describe('describeAutoAccept', () => {
  it('uses append phrasing for flags and set phrasing for env vars', () => {
    expect(describeAutoAccept('claude-code')).toBe(
      'Appends --dangerously-skip-permissions on resume',
    );
    expect(describeAutoAccept('opencode')).toBe('Sets OPENCODE_PERMISSION={"*":"allow"} on resume');
  });

  it('falls back to a generic sentence when no tool is known', () => {
    // A project that has only ever run shells still gets the setting; the hint
    // has to say something true rather than name a flag that does not apply.
    expect(describeAutoAccept(null)).toBe('Skips tool approval prompts on resume');
    expect(describeAutoAccept('shell')).toBe('Skips tool approval prompts on resume');
  });
});
