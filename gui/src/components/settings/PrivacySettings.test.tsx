import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }));

import PrivacySettings from './PrivacySettings';
import { useDomainStore } from '../../stores/domain';
import { DEFAULT_TERMINAL_PERMISSIONS, DEFAULT_TRANSCRIPTS, DEFAULT_UPDATES } from '../../types';

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  useDomainStore.setState({
    transcripts: DEFAULT_TRANSCRIPTS,
    updates: DEFAULT_UPDATES,
    terminalPermissions: DEFAULT_TERMINAL_PERMISSIONS,
  });
});

describe('PrivacySettings — terminal permissions', () => {
  it('renders the configured policy and toggles', () => {
    render(<PrivacySettings />);
    expect(screen.getByRole('group', { name: 'OSC 52 clipboard writes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('switch', { name: 'Open terminal links' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.queryByRole('switch', { name: 'Allow file:// links' })).toBeNull();
  });

  it('saves the whole section when the OSC 52 policy changes, keeping the other fields', () => {
    render(<PrivacySettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(invoke).toHaveBeenCalledWith('save_terminal_permissions', {
      terminalPermissions: { ...DEFAULT_TERMINAL_PERMISSIONS, osc52_clipboard: 'allow' },
    });
    expect(useDomainStore.getState().terminalPermissions.osc52_clipboard).toBe('allow');
  });

  it('toggles OSC 8 link opening', () => {
    render(<PrivacySettings />);
    fireEvent.click(screen.getByRole('switch', { name: 'Open terminal links' }));

    expect(invoke).toHaveBeenCalledWith('save_terminal_permissions', {
      terminalPermissions: { ...DEFAULT_TERMINAL_PERMISSIONS, osc8_links_enabled: false },
    });
  });

  it('reverts the store on a save failure', async () => {
    invoke.mockRejectedValueOnce(new Error('disk full'));
    render(<PrivacySettings />);
    fireEvent.click(screen.getByRole('button', { name: 'Off' }));

    await screen.findByRole('status');
    expect(useDomainStore.getState().terminalPermissions).toEqual(DEFAULT_TERMINAL_PERMISSIONS);
  });
});
