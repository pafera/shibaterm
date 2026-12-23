import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import AdvancedSettings from './AdvancedSettings';
import { useDomainStore } from '../../stores/domain';
import { DEFAULT_SESSION_DISCOVERY, DEFAULT_TERMINALS } from '../../types';

const saves = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd);

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((cmd: string) => {
    if (cmd === 'list_declared_tools' || cmd === 'list_remote_host_profiles') {
      return Promise.resolve([]);
    }
    if (cmd === 'get_exclude_dynamic_system_prompt_sections') {
      return Promise.resolve(false);
    }
    return Promise.resolve(undefined);
  });
  useDomainStore.setState({
    sessionDiscovery: DEFAULT_SESSION_DISCOVERY,
    terminals: DEFAULT_TERMINALS,
  });
});

describe('AdvancedSettings session-discovery fields', () => {
  it('shows the default ignored path components and purge toggle', async () => {
    render(<AdvancedSettings />);
    await waitFor(() =>
      expect(screen.getByLabelText('Ignored path components')).toHaveValue('bench'),
    );
    expect(screen.getByLabelText('Purge bench/ projects at next launch')).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('saves an edited ignored-components list', async () => {
    render(<AdvancedSettings />);
    fireEvent.change(screen.getByLabelText('Ignored path components'), {
      target: { value: 'bench scratch' },
    });

    await waitFor(() => expect(saves('save_session_discovery')).toHaveLength(1));
    expect(saves('save_session_discovery')[0][1]).toEqual({
      discovery: { ...DEFAULT_SESSION_DISCOVERY, ignore_path_components: ['bench', 'scratch'] },
    });
  });

  it('saves the purge toggle', async () => {
    render(<AdvancedSettings />);
    fireEvent.click(screen.getByLabelText('Purge bench/ projects at next launch'));

    await waitFor(() => expect(saves('save_session_discovery')).toHaveLength(1));
    expect(saves('save_session_discovery')[0][1]).toEqual({
      discovery: { ...DEFAULT_SESSION_DISCOVERY, purge_bench_projects: true },
    });
  });
});

// The controlled input used to re-render `args.join(' ')` after every
// keystroke, and the parsed array rejoins without the space between flags — so
// a second flag could never be typed. The raw text is held until it is parsed.
describe('AdvancedSettings space-separated fields', () => {
  it('keeps the space between flags as they are typed', () => {
    render(<AdvancedSettings />);
    fireEvent.click(screen.getByText('Add a tool…'));

    const input = screen.getByLabelText('Resume flags') as HTMLInputElement;
    for (const ch of '--resume --yes') {
      fireEvent.change(input, { target: { value: input.value + ch } });
    }

    expect(input).toHaveValue('--resume --yes');
  });
});

// Every command rejects with a tagged {kind, details} object; String() on it
// rendered "[object Object]" where the user needed the reason.
describe('AdvancedSettings backend error rendering', () => {
  it('shows the formatted reason, not [object Object], when a save fails', async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'list_declared_tools' || cmd === 'list_remote_host_profiles') {
        return Promise.resolve([]);
      }
      if (cmd === 'get_exclude_dynamic_system_prompt_sections') return Promise.resolve(false);
      if (cmd === 'validate_declared_tool') return Promise.resolve(null);
      if (cmd === 'save_declared_tool') {
        return Promise.reject({
          kind: 'config',
          details: { message: 'program not found on PATH' },
        });
      }
      return Promise.resolve(undefined);
    });
    render(<AdvancedSettings />);
    fireEvent.click(screen.getByText('Add a tool…'));
    fireEvent.change(screen.getByLabelText('Tool id'), { target: { value: 'mytool' } });
    fireEvent.change(screen.getByLabelText('Tool program'), { target: { value: 'mytool' } });
    fireEvent.click(screen.getByText('Save tool'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('program not found on PATH');
    expect(alert).not.toHaveTextContent('[object Object]');
  });
});

describe('AdvancedSettings prompt-cache toggle', () => {
  it('reflects the backend value and off by default', async () => {
    render(<AdvancedSettings />);
    await waitFor(() =>
      expect(screen.getByLabelText('Exclude dynamic system-prompt sections')).toHaveAttribute(
        'aria-checked',
        'false',
      ),
    );
  });

  it('saves the flipped value, opt-in only on click', async () => {
    render(<AdvancedSettings />);
    await waitFor(() =>
      expect(screen.getByLabelText('Exclude dynamic system-prompt sections')).toHaveAttribute(
        'aria-checked',
        'false',
      ),
    );
    fireEvent.click(screen.getByLabelText('Exclude dynamic system-prompt sections'));

    await waitFor(() =>
      expect(saves('save_exclude_dynamic_system_prompt_sections')).toHaveLength(1),
    );
    expect(saves('save_exclude_dynamic_system_prompt_sections')[0][1]).toEqual({
      enabled: true,
    });
    expect(screen.getByLabelText('Exclude dynamic system-prompt sections')).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });
});

describe('AdvancedSettings saved remote hosts', () => {
  it('lists saved profiles and offers Add when none exist', async () => {
    render(<AdvancedSettings />);
    await waitFor(() => expect(screen.getByText('None saved.')).toBeInTheDocument());
    expect(screen.getByText('Add a saved host…')).toBeInTheDocument();
  });

  it('renders an existing profile with its host and default directory', async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'list_remote_host_profiles') {
        return Promise.resolve([
          { nickname: 'GPU box', host: 'gpu.example.com', default_cwd: '/home/me/code' },
        ]);
      }
      if (cmd === 'list_declared_tools') return Promise.resolve([]);
      if (cmd === 'get_exclude_dynamic_system_prompt_sections') return Promise.resolve(false);
      return Promise.resolve(undefined);
    });
    render(<AdvancedSettings />);
    await waitFor(() => expect(screen.getByText(/GPU box/)).toBeInTheDocument());
    expect(screen.getByText(/gpu\.example\.com/)).toBeInTheDocument();
    expect(screen.getByText(/\/home\/me\/code/)).toBeInTheDocument();
  });

  it('saves a new profile with nickname and host filled in', async () => {
    render(<AdvancedSettings />);
    await waitFor(() => expect(screen.getByText('Add a saved host…')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Add a saved host…'));
    fireEvent.change(screen.getByLabelText('Host nickname'), {
      target: { value: 'GPU box' },
    });
    fireEvent.change(screen.getByLabelText('Host'), {
      target: { value: 'gpu.example.com' },
    });
    fireEvent.click(screen.getByText('Save host'));

    await waitFor(() => expect(saves('save_remote_host_profile')).toHaveLength(1));
    expect(saves('save_remote_host_profile')[0][1]).toEqual({
      profile: { nickname: 'GPU box', host: 'gpu.example.com', default_cwd: null },
    });
  });

  it('removes a profile by nickname', async () => {
    invoke.mockImplementation((cmd: string) => {
      if (cmd === 'list_remote_host_profiles') {
        return Promise.resolve([
          { nickname: 'GPU box', host: 'gpu.example.com', default_cwd: null },
        ]);
      }
      if (cmd === 'list_declared_tools') return Promise.resolve([]);
      if (cmd === 'get_exclude_dynamic_system_prompt_sections') return Promise.resolve(false);
      return Promise.resolve(undefined);
    });
    render(<AdvancedSettings />);
    await waitFor(() => expect(screen.getByText(/GPU box/)).toBeInTheDocument());
    fireEvent.click(screen.getByText('Remove'));

    await waitFor(() => expect(saves('remove_remote_host_profile')).toHaveLength(1));
    expect(saves('remove_remote_host_profile')[0][1]).toEqual({ nickname: 'GPU box' });
  });
});
