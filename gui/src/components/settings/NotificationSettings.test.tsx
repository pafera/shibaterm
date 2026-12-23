import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../lib/notifications', () => ({
  requestNotificationPermission: vi.fn().mockResolvedValue('granted'),
}));

import NotificationSettings from './NotificationSettings';
import { DEFAULT_NOTIFICATIONS } from '../../types';

function setup(overrides: Partial<typeof DEFAULT_NOTIFICATIONS> = {}) {
  const onChange = vi.fn();
  render(
    <NotificationSettings
      notifications={{ ...DEFAULT_NOTIFICATIONS, ...overrides }}
      onChange={onChange}
      permission="granted"
      onPermissionChange={vi.fn()}
    />,
  );
  return { onChange };
}

describe('NotificationSettings quiet hours', () => {
  // Quiet hours are enforced by the backend and were only settable by
  // hand-editing config.toml — there was no control here at all.
  it('renders the configured start and end times', () => {
    setup({ quiet_hours_start: '22:00', quiet_hours_end: '08:00' });
    expect(screen.getByLabelText('Quiet hours start')).toHaveValue('22:00');
    expect(screen.getByLabelText('Quiet hours end')).toHaveValue('08:00');
  });

  it('patches the start time when changed', () => {
    const { onChange } = setup();
    fireEvent.change(screen.getByLabelText('Quiet hours start'), {
      target: { value: '23:00' },
    });
    expect(onChange).toHaveBeenCalledWith({ quiet_hours_start: '23:00' });
  });

  it('patches the end time when changed', () => {
    const { onChange } = setup();
    fireEvent.change(screen.getByLabelText('Quiet hours end'), {
      target: { value: '07:30' },
    });
    expect(onChange).toHaveBeenCalledWith({ quiet_hours_end: '07:30' });
  });

  it('clears a bound back to null rather than an empty string', () => {
    const { onChange } = setup({ quiet_hours_start: '22:00' });
    fireEvent.change(screen.getByLabelText('Quiet hours start'), { target: { value: '' } });
    expect(onChange).toHaveBeenCalledWith({ quiet_hours_start: null });
  });
});
