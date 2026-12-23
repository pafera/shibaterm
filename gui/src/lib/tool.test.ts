import { describe, it, expect } from 'vitest';
import {
  aiToolFromCommand,
  isKnownTool,
  isShell,
  KNOWN_TOOLS,
  sessionLabel,
  toolDisplayName,
} from './tool';

describe('isKnownTool', () => {
  it('returns true for every canonical short id', () => {
    for (const t of KNOWN_TOOLS) {
      expect(isKnownTool(t)).toBe(true);
    }
  });

  it('returns false for unknown / custom names', () => {
    expect(isKnownTool('my-cli')).toBe(false);
    expect(isKnownTool('')).toBe(false);
    expect(isKnownTool('Claude Code')).toBe(false); // not canonical
  });
});

describe('isShell', () => {
  it('matches only the canonical shell id', () => {
    expect(isShell('shell')).toBe(true);
    expect(isShell('claude-code')).toBe(false);
    expect(isShell('Shell' as unknown as 'shell')).toBe(false);
  });
});

describe('toolDisplayName', () => {
  it('renders display names for known canonical ids', () => {
    expect(toolDisplayName('claude-code')).toBe('Claude Code');
    expect(toolDisplayName('codex')).toBe('Codex');
    expect(toolDisplayName('copilot')).toBe('Copilot');
    expect(toolDisplayName('opencode')).toBe('OpenCode');
    expect(toolDisplayName('pi')).toBe('Pi');
    expect(toolDisplayName('shibacode')).toBe('ShibaCode');
    expect(toolDisplayName('shell')).toBe('Shell');
  });

  it('normalises legacy spellings stored in older DB rows', () => {
    expect(toolDisplayName('claude')).toBe('Claude Code');
    expect(toolDisplayName('Claude Code')).toBe('Claude Code');
    expect(toolDisplayName('OpenAI Codex')).toBe('Codex');
    expect(toolDisplayName('GitHub Copilot')).toBe('Copilot');
  });

  it('falls back to the raw string for unknown custom tools', () => {
    expect(toolDisplayName('my-custom-cli')).toBe('my-custom-cli');
    expect(toolDisplayName('aider')).toBe('aider');
  });
});

describe('aiToolFromCommand', () => {
  it('detects a bare AI CLI invocation', () => {
    expect(aiToolFromCommand('claude')).toBe('claude-code');
    expect(aiToolFromCommand('codex')).toBe('codex');
    expect(aiToolFromCommand('opencode')).toBe('opencode');
  });

  it('detects an AI CLI with arguments', () => {
    expect(aiToolFromCommand('claude --resume')).toBe('claude-code');
    expect(aiToolFromCommand("codex exec 'do the thing'")).toBe('codex');
  });

  it('resolves node-wrapped launchers via the script path', () => {
    expect(aiToolFromCommand('node /usr/local/bin/claude')).toBe('claude-code');
    expect(aiToolFromCommand('node /Users/x/.bun/bin/opencode --port 0')).toBe('opencode');
  });

  it('matches the copilot subcommand of gh', () => {
    expect(aiToolFromCommand('gh copilot suggest')).toBe('copilot');
  });

  it('returns null for non-AI commands and empty input', () => {
    expect(aiToolFromCommand('vim README.md')).toBeNull();
    expect(aiToolFromCommand('npm run dev')).toBeNull();
    expect(aiToolFromCommand('gh pr list')).toBeNull();
    expect(aiToolFromCommand(null)).toBeNull();
    expect(aiToolFromCommand(undefined)).toBeNull();
    expect(aiToolFromCommand('')).toBeNull();
  });

  it('does not partial-match a longer token (pip is not pi)', () => {
    expect(aiToolFromCommand('pip install requests')).toBeNull();
  });
});

describe('sessionLabel', () => {
  it('leads with the project, which is what distinguishes same-tool sessions', () => {
    expect(sessionLabel('shibaterm', 'claude-code')).toBe('shibaterm — Claude Code');
    expect(sessionLabel('starling', 'claude-code')).toBe('starling — Claude Code');
  });

  it('degrades to the bare tool name before the projects list has loaded', () => {
    expect(sessionLabel(undefined, 'claude-code')).toBe('Claude Code');
  });

  it('display-cases the tool, including legacy DB spellings', () => {
    expect(sessionLabel('p', 'claude')).toBe('p — Claude Code');
    expect(sessionLabel('p', 'opencode')).toBe('p — OpenCode');
  });
});
