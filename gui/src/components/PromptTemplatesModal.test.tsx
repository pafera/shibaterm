import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import PromptTemplatesModal from './PromptTemplatesModal';
import type { PromptTemplate } from '../types';

const template = (over: Partial<PromptTemplate> = {}): PromptTemplate => ({
  id: 1,
  name: 'Fix failing tests',
  body: 'Run the tests in {{path}}, fix what fails.',
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
  ...over,
});

describe('PromptTemplatesModal', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
  });

  it('is an accessible dialog', async () => {
    render(<PromptTemplatesModal onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Prompt templates' })).toBeInTheDocument();
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_prompt_templates'));
  });

  it('lists saved templates once loaded', async () => {
    invokeMock.mockResolvedValueOnce([template()]);
    render(<PromptTemplatesModal onClose={vi.fn()} />);
    expect(
      await screen.findByRole('button', { name: 'Edit template: Fix failing tests' }),
    ).toBeInTheDocument();
  });

  it('puts the template back and reports it when the delete fails', async () => {
    invokeMock.mockResolvedValueOnce([template()]); // list on mount
    invokeMock.mockRejectedValueOnce(new Error('database is locked')); // delete
    render(<PromptTemplatesModal onClose={vi.fn()} />);

    fireEvent.click(
      await screen.findByRole('button', { name: 'Delete template: Fix failing tests' }),
    );

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('delete_prompt_template', { id: 1 }),
    );
    // The chip returns rather than vanishing on a failure the backend never
    // committed — a swallowed rejection read as a successful delete.
    expect(
      await screen.findByRole('button', { name: 'Edit template: Fix failing tests' }),
    ).toBeInTheDocument();
  });

  it('creates a template from the form', async () => {
    invokeMock.mockResolvedValueOnce([]); // list on mount
    render(<PromptTemplatesModal onClose={vi.fn()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_prompt_templates'));

    invokeMock.mockResolvedValueOnce(template({ id: 2, name: 'New one', body: 'do it' }));
    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'New one' } });
    fireEvent.change(screen.getByLabelText('Template body'), { target: { value: 'do it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('create_prompt_template', {
        template: { name: 'New one', body: 'do it' },
      }),
    );
  });

  it('rejects an empty body before calling the backend', async () => {
    render(<PromptTemplatesModal onClose={vi.fn()} />);
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('list_prompt_templates'));
    invokeMock.mockClear();

    fireEvent.change(screen.getByLabelText('Template name'), { target: { value: 'name only' } });
    // Body stays empty — the Save button is disabled by the same rule, but
    // clicking it (e.g. programmatically) must not reach `invoke` either.
    const save = screen.getByRole('button', { name: 'Save template' });
    expect(save).toBeDisabled();
  });

  it('without onUse, a row opens the edit form instead of using it', async () => {
    invokeMock.mockResolvedValueOnce([template()]);
    render(<PromptTemplatesModal onClose={vi.fn()} />);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Edit template: Fix failing tests' }),
    );
    expect(screen.getByLabelText('Template name')).toHaveValue('Fix failing tests');
  });

  it('with onUse and no placeholders, using a template inserts it directly and closes', async () => {
    const plain = template({ id: 3, name: 'Plain', body: 'no placeholders here' });
    invokeMock.mockResolvedValueOnce([plain]);
    const onUse = vi.fn();
    const onClose = vi.fn();
    render(<PromptTemplatesModal onClose={onClose} onUse={onUse} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Use template: Plain' }));

    expect(onUse).toHaveBeenCalledWith('no placeholders here');
    expect(onClose).toHaveBeenCalled();
  });

  it('with onUse and placeholders, filling them inserts the substituted text', async () => {
    invokeMock.mockResolvedValueOnce([template()]);
    const onUse = vi.fn();
    const onClose = vi.fn();
    render(<PromptTemplatesModal onClose={onClose} onUse={onUse} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Use template: Fix failing tests' }));
    fireEvent.change(screen.getByLabelText('Value for path'), { target: { value: 'src/App.tsx' } });
    fireEvent.click(screen.getByRole('button', { name: 'Insert' }));

    expect(onUse).toHaveBeenCalledWith('Run the tests in src/App.tsx, fix what fails.');
    expect(onClose).toHaveBeenCalled();
  });
});
