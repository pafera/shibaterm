import { describe, it, expect, vi, beforeEach } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }));

import type { PromptTemplate } from '../types';
import {
  createPromptTemplate,
  extractPlaceholders,
  fillTemplate,
  loadPromptTemplates,
  MAX_TEMPLATE_NAME_LEN,
  validateTemplateBody,
  validateTemplateName,
} from './promptTemplates';

const template = (over: Partial<PromptTemplate> = {}): PromptTemplate => ({
  id: 1,
  name: 'Fix failing tests',
  body: 'Run the tests in {{path}}, fix what fails, then {{next_step}}.',
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
  ...over,
});

describe('extractPlaceholders', () => {
  it('finds every distinct placeholder, in first-appearance order', () => {
    expect(extractPlaceholders('do {{a}} then {{b}} then {{a}} again')).toEqual(['a', 'b']);
  });

  it('is empty for a body with none', () => {
    expect(extractPlaceholders('just do the thing')).toEqual([]);
  });

  it('tolerates stray whitespace inside the braces', () => {
    expect(extractPlaceholders('{{ path }}')).toEqual(['path']);
  });

  it('ignores an unclosed or malformed brace pair', () => {
    expect(extractPlaceholders('{{path} and {name}}')).toEqual([]);
  });
});

describe('fillTemplate', () => {
  it('substitutes every placeholder it has a value for', () => {
    expect(fillTemplate('fix {{path}}', { path: 'src/App.tsx' })).toBe('fix src/App.tsx');
  });

  it('leaves an unfilled placeholder as literal text, not blank', () => {
    expect(fillTemplate('fix {{path}}', {})).toBe('fix {{path}}');
  });

  it('substitutes an explicit empty string, distinct from "no value given"', () => {
    expect(fillTemplate('fix {{path}}', { path: '' })).toBe('fix ');
  });
});

describe('validateTemplateName', () => {
  it('requires a non-empty name', () => {
    expect(validateTemplateName('  ', [], null)).not.toBeNull();
  });

  it('refuses a name already used by another template', () => {
    const existing = [template({ id: 1, name: 'dup' })];
    expect(validateTemplateName('dup', existing, null)).not.toBeNull();
  });

  it('allows a template to keep its own name while editing', () => {
    const existing = [template({ id: 1, name: 'dup' })];
    expect(validateTemplateName('dup', existing, 1)).toBeNull();
  });

  it('refuses a name over the length cap', () => {
    expect(validateTemplateName('x'.repeat(MAX_TEMPLATE_NAME_LEN + 1), [], null)).not.toBeNull();
  });

  it('accepts an ordinary unique name', () => {
    expect(validateTemplateName('New template', [], null)).toBeNull();
  });
});

describe('validateTemplateBody', () => {
  it('requires a non-empty body', () => {
    expect(validateTemplateBody('   ')).not.toBeNull();
  });

  it('accepts an ordinary body', () => {
    expect(validateTemplateBody('do the thing')).toBeNull();
  });
});

// `log_diagnostic` has to succeed: `logRejection`'s own swallowed rejection
// routes through this same `invoke`, so a blanket rejection would fail the
// logging too, not just the command under test.
const failing = (command: string, message: string) =>
  invokeMock.mockImplementation((cmd: string) =>
    cmd === command ? Promise.reject(new Error(message)) : Promise.resolve(),
  );

describe('loadPromptTemplates', () => {
  beforeEach(() => invokeMock.mockReset());

  it('returns the invoked list', async () => {
    invokeMock.mockResolvedValueOnce([template()]);
    const result = await loadPromptTemplates();
    expect(result).toEqual([template()]);
    expect(invokeMock).toHaveBeenCalledWith('list_prompt_templates');
  });

  it('is an empty list, not a rejection, when the backend call fails', async () => {
    failing('list_prompt_templates', 'nope');
    expect(await loadPromptTemplates()).toEqual([]);
  });
});

describe('createPromptTemplate', () => {
  beforeEach(() => invokeMock.mockReset());

  it('passes the template through and returns the created row', async () => {
    invokeMock.mockResolvedValueOnce(template());
    const result = await createPromptTemplate({ name: 'Fix failing tests', body: 'x' });
    expect(result).toEqual(template());
    expect(invokeMock).toHaveBeenCalledWith('create_prompt_template', {
      template: { name: 'Fix failing tests', body: 'x' },
    });
  });

  it('is null, not a rejection, when the backend refuses it', async () => {
    failing('create_prompt_template', 'duplicate name');
    expect(await createPromptTemplate({ name: 'x', body: 'y' })).toBeNull();
  });
});
