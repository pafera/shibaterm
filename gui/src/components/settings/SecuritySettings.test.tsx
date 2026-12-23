import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import SecuritySettings from './SecuritySettings';
import { describeDeclaredTool } from '../../lib/tool';
import { useDomainStore } from '../../stores/domain';
import type { ToolSpec } from '../../types';

const TOOL: ToolSpec = {
  id: 'mycli',
  display_name: 'My CLI',
  exe: 'mycli',
  resume_args: ['--resume'],
  resume_id_inline: false,
  auto_accept_flag: null,
  new_session_args: [],
  fork_args: [],
  name_args: [],
  extra_args: ['--flag'],
  source: 'import',
};

function mockBackend(overrides: Record<string, unknown> = {}) {
  const answers: Record<string, unknown> = {
    list_declared_tools: [],
    list_projects: [],
    list_remote_host_profiles: [],
    ...overrides,
  };
  invokeMock.mockImplementation((cmd: string) => Promise.resolve(answers[cmd]));
}

describe('SecuritySettings', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    mockBackend();
    useDomainStore.setState({
      terminalPermissions: {
        osc52_clipboard: 'ask',
        osc8_links_enabled: true,
        allow_file_links: false,
        confirm_multiline_paste: 'unbracketed',
      },
    });
  });

  it('says nothing is loosened on a default posture', async () => {
    render(<SecuritySettings />);
    await screen.findByText(/Nothing here has been loosened/);
  });

  it('lists a declared tool with its argv and removes it in one click', async () => {
    mockBackend({ list_declared_tools: [TOOL] });
    render(<SecuritySettings />);

    await screen.findByText(/Declared launch command: mycli/);
    expect(screen.getByText('mycli --resume --flag')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('remove_declared_tool', { id: 'mycli' }),
    );
  });

  it('lists an auto-accept project and disarms it', async () => {
    mockBackend({
      list_projects: [
        { id: 7, name: 'demo', path: '/code/demo', auto_accept: true },
        { id: 8, name: 'other', path: '/code/other', auto_accept: false },
      ],
    });
    render(<SecuritySettings />);

    await screen.findByText(/Auto-accept armed: demo/);
    expect(screen.queryByText(/Auto-accept armed: other/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Disarm' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('set_project_auto_accept', {
        projectId: 7,
        enabled: false,
      }),
    );
  });

  it('offers a one-click revert when OSC 52 is set to allow', async () => {
    useDomainStore.setState({
      terminalPermissions: {
        osc52_clipboard: 'allow',
        osc8_links_enabled: true,
        allow_file_links: false,
        confirm_multiline_paste: 'unbracketed',
      },
    });
    render(<SecuritySettings />);

    const revert = await screen.findByRole('button', { name: 'Require a prompt' });
    fireEvent.click(revert);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('save_terminal_permissions', {
        terminalPermissions: {
          osc52_clipboard: 'ask',
          osc8_links_enabled: true,
          allow_file_links: false,
          confirm_multiline_paste: 'unbracketed',
        },
      }),
    );
  });

  it('lists a remote host and removes it', async () => {
    mockBackend({
      list_remote_host_profiles: [{ nickname: 'box', host: 'example.com', default_cwd: null }],
    });
    render(<SecuritySettings />);

    await screen.findByText(/Remote host: box/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('remove_remote_host_profile', { nickname: 'box' }),
    );
  });

  it('describeDeclaredTool names the exe and every argv list', () => {
    expect(describeDeclaredTool(TOOL)).toBe('mycli --resume --flag');
  });
});
