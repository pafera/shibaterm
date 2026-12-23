import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AutoAcceptConfirmModal from './AutoAcceptConfirmModal';

function setup(tool: string | null) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(
    <AutoAcceptConfirmModal
      projectName="shibaterm"
      tool={tool}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />,
  );
  return { onCancel, onConfirm };
}

describe('AutoAcceptConfirmModal', () => {
  it('names the project the durable setting would apply to', () => {
    setup('claude-code');

    expect(screen.getByRole('dialog', { name: 'Enable Auto Accept' })).toBeInTheDocument();
    expect(screen.getByText(/Enable Auto Accept for shibaterm\?/)).toBeInTheDocument();
    expect(screen.getByText(/durable/)).toBeInTheDocument();
  });

  // Printing the literal string is the whole argument for this dialog existing:
  // `--dangerously-skip-permissions` reads as a warning where a switch labelled
  // "Auto Accept" does not.
  it.each([
    ['claude-code', '--dangerously-skip-permissions', /appended to its arguments/],
    ['copilot', '--allow-all-tools', /appended to its arguments/],
    ['codex', '--dangerously-bypass-approvals-and-sandbox', /appended to its arguments/],
    ['opencode', 'OPENCODE_PERMISSION={"*":"allow"}', /in its environment/],
  ])('shows the literal grant for %s', (tool, text, placement) => {
    setup(tool);

    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText(placement, { exact: false })).toBeInTheDocument();
  });

  it('describes the effect generically for a project with no capable session yet', () => {
    // The setting is durable, so it still governs whatever is started in this
    // directory later. The dialog cannot name a flag here, but staying silent
    // about the consequence would be worse than a generic sentence.
    setup(null);

    expect(screen.getByText(/approval prompts disabled/)).toBeInTheDocument();
    expect(screen.queryByText('--dangerously-skip-permissions')).not.toBeInTheDocument();
  });

  it('enables only on the explicit button', () => {
    const { onConfirm, onCancel } = setup('claude-code');

    fireEvent.click(screen.getByRole('button', { name: 'Enable for this project' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  // Enter on a freshly opened dialog must not disable approvals: the danger
  // button is not the default.
  it('opens with Cancel focused, not the danger button', async () => {
    setup('claude-code');

    await waitFor(() => expect(document.activeElement).toHaveTextContent('Cancel'));
    expect(screen.getByRole('button', { name: 'Enable for this project' })).not.toHaveFocus();
  });

  it.each([
    ['Cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))],
    ['Escape', () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['a backdrop click', () => fireEvent.click(document.querySelector('[aria-hidden="true"]')!)],
  ])('dismisses without enabling on %s', (_label, dismiss) => {
    const { onConfirm, onCancel } = setup('claude-code');

    dismiss();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
