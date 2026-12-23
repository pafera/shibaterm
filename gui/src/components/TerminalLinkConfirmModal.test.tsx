import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import TerminalLinkConfirmModal from './TerminalLinkConfirmModal';

function setup() {
  const onDeny = vi.fn();
  const onAllow = vi.fn();
  render(
    <TerminalLinkConfirmModal
      displayText="github.com/anthropics/claude-code"
      uri="https://evil.example/login"
      onDeny={onDeny}
      onAllow={onAllow}
    />,
  );
  return { onDeny, onAllow };
}

describe('TerminalLinkConfirmModal', () => {
  it('shows both what the link said and where it goes', () => {
    setup();

    expect(screen.getByRole('dialog', { name: 'Confirm link destination' })).toBeInTheDocument();
    expect(screen.getByText('github.com/anthropics/claude-code')).toBeInTheDocument();
    expect(screen.getByText('https://evil.example/login')).toBeInTheDocument();
  });

  // A terminal user presses Enter reflexively when a panel appears. On this
  // panel that would open the link that lied about its destination.
  it('opens with Cancel focused, not Open anyway', async () => {
    setup();

    await waitFor(() => expect(document.activeElement).toHaveTextContent('Cancel'));
    expect(screen.getByRole('button', { name: 'Open anyway' })).not.toHaveFocus();
  });
});
