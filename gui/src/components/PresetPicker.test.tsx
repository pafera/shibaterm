import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import PresetPicker from './PresetPicker';
import type { SessionPreset } from '../types';

const preset = (over: Partial<SessionPreset> = {}): SessionPreset => ({
  id: 1,
  scope: 'new',
  path: '/code/shibaterm',
  tools: 'claude-code',
  branch: null,
  remote_host: null,
  prompt: null,
  used_at: '2026-08-31T00:00:00Z',
  ...over,
});

function mockPresets(list: SessionPreset[]) {
  invokeMock.mockImplementation((cmd: string) =>
    cmd === 'list_session_presets' ? Promise.resolve(list) : Promise.resolve(true),
  );
}

describe('PresetPicker', () => {
  beforeEach(() => invokeMock.mockReset());

  // An empty control asking to be understood is worse than a modal that looks
  // the way it always has.
  it('renders nothing when nothing is remembered', async () => {
    mockPresets([]);
    const { container } = render(<PresetPicker scope="new" onApply={() => {}} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('lists what is remembered and applies the one clicked', async () => {
    const onApply = vi.fn();
    const row = preset({ branch: 'fix/auth' });
    mockPresets([row]);
    render(<PresetPicker scope="new" onApply={onApply} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Use configuration:/ }));
    expect(onApply).toHaveBeenCalledWith(row);
  });

  it('asks for its own scope', async () => {
    mockPresets([]);
    render(<PresetPicker scope="fanout" onApply={() => {}} />);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('list_session_presets', { scope: 'fanout' }),
    );
  });

  // Removed locally first: re-listing to learn the row is gone would blank the
  // strip mid-click.
  it('drops a forgotten preset from the strip immediately', async () => {
    mockPresets([preset(), preset({ id: 2, path: '/code/atlas' })]);
    render(<PresetPicker scope="new" onApply={() => {}} />);
    const forget = await screen.findAllByRole('button', { name: /^Forget configuration:/ });
    fireEvent.click(forget[0]);
    await waitFor(() =>
      expect(screen.getAllByRole('button', { name: /^Use configuration:/ })).toHaveLength(1),
    );
    expect(invokeMock).toHaveBeenCalledWith('delete_session_preset', { id: 1 });
  });
});
