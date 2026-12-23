import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ClaudeHooksStatus } from '../../types';
import ClaudeHooksSettings from './ClaudeHooksSettings';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const status = (overrides: Partial<ClaudeHooksStatus> = {}): ClaudeHooksStatus => ({
  settings_path: '/Users/me/.claude/settings.json',
  command: "'/Applications/ShibaTerm.app/Contents/MacOS/shibaterm-cli' hook",
  status: 'not_installed',
  error: null,
  ...overrides,
});

describe('ClaudeHooksSettings', () => {
  beforeEach(() => invoke.mockReset());

  it('shows the exact change before writing anything, and installs only on confirm', async () => {
    invoke.mockResolvedValueOnce(status());
    render(<ClaudeHooksSettings />);
    fireEvent.click(await screen.findByText('Install hooks…'));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(screen.getByText('/Users/me/.claude/settings.json')).toBeInTheDocument();
    expect(screen.getByText(status().command as string)).toBeInTheDocument();

    invoke.mockResolvedValueOnce(status({ status: 'installed' }));
    fireEvent.click(screen.getByText('Install'));
    expect(await screen.findByText('Installed')).toBeInTheDocument();
    expect(invoke).toHaveBeenLastCalledWith('install_claude_hooks');
  });

  it('cancelling writes nothing', async () => {
    invoke.mockResolvedValueOnce(status());
    render(<ClaudeHooksSettings />);
    fireEvent.click(await screen.findByText('Install hooks…'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('removes installed hooks and reports a failure', async () => {
    invoke.mockResolvedValueOnce(status({ status: 'installed' }));
    render(<ClaudeHooksSettings />);
    invoke.mockRejectedValueOnce(new Error('settings.json is not valid JSON'));
    fireEvent.click(await screen.findByText('Remove hooks'));
    expect(await screen.findByText(/not valid JSON/)).toBeInTheDocument();
    expect(invoke).toHaveBeenLastCalledWith('uninstall_claude_hooks');
  });

  it('cannot install without the CLI, and says why a file is unreadable', async () => {
    invoke.mockResolvedValueOnce(status({ command: null, status: null, error: 'bad json' }));
    render(<ClaudeHooksSettings />);
    expect(await screen.findByText(/Cannot read settings: bad json/)).toBeInTheDocument();
    expect(screen.queryByText('Install hooks…')).toBeNull();
  });
});
