import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

// The picker reads presets and writes the colour over IPC; the module graph
// pulls Tauri in at import time, so it is mocked before anything else loads.
// Every call answers with a promise — the diagnostic log's own `invoke(...)`
// chains a `.catch`.
const invokeMock = vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined);
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (cmd: string, args?: unknown) => invokeMock(cmd, args),
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }));

import ColorPicker from './ColorPicker';
import { useDomainStore } from '../stores/domain';
import type { Project } from '../types';

const project: Project = {
  id: 10,
  name: 'shibaterm',
  path: '/repos/shibaterm',
  bg_color: null,
  terminal_theme: null,
  discovered: false,
  auto_accept: false,
  transcripts_enabled: null,
  notifications_mode: null,
  created_at: null,
  updated_at: null,
  workspace: null,
  archived: false,
};

const PRESETS = { colors: { presets: [{ name: 'Navy', hex: '#000033' }] } };

const renderPicker = (onClose = vi.fn()) => {
  render(<ColorPicker projectId={10} onClose={onClose} />);
  return onClose;
};

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd) => (cmd === 'get_config' ? PRESETS : undefined));
  useDomainStore.setState({ projects: [project] });
});

describe('ColorPicker', () => {
  it('saves the chosen preset and closes', async () => {
    const onClose = renderPicker();

    fireEvent.click(await screen.findByRole('radio', { name: /Navy/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(invokeMock).toHaveBeenCalledWith('update_project_color', {
      projectId: 10,
      color: '#000033',
    });
    expect(useDomainStore.getState().projects[0].bg_color).toBe('#000033');
  });

  // The dialog stays open on a rejected write, so it has to say why: a swatch
  // that looks ignored is indistinguishable from a dead control.
  it('shows why a color could not be saved', async () => {
    invokeMock.mockImplementation(async (...args: unknown[]) => {
      const cmd = args[0];
      if (cmd === 'get_config') return PRESETS;
      if (cmd === 'update_project_color') throw new Error('disk full');
      return undefined;
    });
    const onClose = renderPicker();

    fireEvent.click(await screen.findByRole('radio', { name: /Navy/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('disk full');
    expect(onClose).not.toHaveBeenCalled();
  });
});
