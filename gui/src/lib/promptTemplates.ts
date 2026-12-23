/**
 * Named, reusable prompt bodies with `{{placeholder}}` fields, filled in at send time. The
 * backend only stores the named body; placeholder extraction and substitution are pure
 * functions here so the picker can preview a filled prompt before it queues anything.
 */

import { invoke } from '@tauri-apps/api/core';
import type { PromptTemplate } from '../types';
import { logRejection } from './diagnosticLog';

/** The fields a caller supplies. */
export interface NewPromptTemplate {
  name: string;
  body: string;
}

export const MAX_TEMPLATE_NAME_LEN = 100;
export const MAX_TEMPLATE_BODY_LEN = 4000;

/** `{{name}}` — letters, digits, underscore, hyphen; no nesting or spaces. */
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g;

/** Every placeholder `body` references, in first-appearance order, deduped. */
export function extractPlaceholders(body: string): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const match of body.matchAll(PLACEHOLDER_RE)) {
    const name = match[1];
    if (!seen.has(name)) {
      seen.add(name);
      ordered.push(name);
    }
  }
  return ordered;
}

/**
 * Substitute every `{{name}}` in `body` with `values[name]`, or leave it
 * untouched if `values` has nothing for it — a half-filled template still
 * renders as text a person can finish editing, rather than throwing.
 */
export function fillTemplate(body: string, values: Record<string, string>): string {
  return body.replace(PLACEHOLDER_RE, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? values[name] : whole,
  );
}

/** Why `name` can't be saved, or `null` when it can. */
export function validateTemplateName(
  name: string,
  existing: PromptTemplate[],
  editingId: number | null,
): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Name is required.';
  if (trimmed.length > MAX_TEMPLATE_NAME_LEN) {
    return `Name is longer than ${MAX_TEMPLATE_NAME_LEN} characters.`;
  }
  const collision = existing.find((t) => t.name === trimmed && t.id !== editingId);
  if (collision) return `A template named "${trimmed}" already exists.`;
  return null;
}

/** Why `body` can't be saved, or `null` when it can. */
export function validateTemplateBody(body: string): string | null {
  if (body.trim() === '') return 'Body is required.';
  if (body.length > MAX_TEMPLATE_BODY_LEN) {
    return `Body is longer than ${MAX_TEMPLATE_BODY_LEN} characters.`;
  }
  return null;
}

/** Every saved template, most recently updated first. Never rejects. */
export async function loadPromptTemplates(): Promise<PromptTemplate[]> {
  try {
    const templates = await invoke<PromptTemplate[]>('list_prompt_templates');
    return Array.isArray(templates) ? templates : [];
  } catch (err) {
    logRejection('list_prompt_templates')(err);
    return [];
  }
}

export async function createPromptTemplate(
  template: NewPromptTemplate,
): Promise<PromptTemplate | null> {
  try {
    return await invoke<PromptTemplate>('create_prompt_template', { template });
  } catch (err) {
    logRejection('create_prompt_template')(err);
    return null;
  }
}

export async function updatePromptTemplate(
  id: number,
  template: NewPromptTemplate,
): Promise<PromptTemplate | null> {
  try {
    return await invoke<PromptTemplate>('update_prompt_template', { id, template });
  } catch (err) {
    logRejection('update_prompt_template')(err);
    return null;
  }
}

export async function deletePromptTemplate(id: number): Promise<boolean> {
  try {
    return await invoke<boolean>('delete_prompt_template', { id });
  } catch (err) {
    logRejection('delete_prompt_template')(err);
    return false;
  }
}
