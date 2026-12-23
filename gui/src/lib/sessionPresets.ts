/**
 * Remembered new-session and fan-out configurations.
 *
 * Both modals opened on blank defaults every time, so a repeated workflow — same repo, same
 * tools, same branch prefix, near-identical prompt — was retyped on every use. The backend
 * records what actually started; this is the frontend's read, write, and label.
 *
 * Recorded after a successful start, never on open: a configuration that
 * failed to start is not one to offer back.
 */

import { invoke } from '@tauri-apps/api/core';
import type { PresetScope, SessionPreset } from '../types';
import { logRejection } from './diagnosticLog';

/** The fields a caller supplies. */
export interface NewSessionPreset {
  scope: PresetScope;
  path: string;
  /** Comma-joined tool ids — several for fan-out, exactly one otherwise. */
  tools: string;
  branch?: string | null;
  remote_host?: string | null;
  prompt?: string | null;
}

/** The tools a preset names, in the order they were picked. */
export function presetTools(preset: Pick<SessionPreset, 'tools'>): string[] {
  return preset.tools.split(',').filter((t) => t !== '');
}

/**
 * The last path segment, for the dropdown label. Handles both separators and
 * a trailing slash, so `/code/shibaterm/` and `C:\code\shibaterm` both read as
 * `shibaterm`; falls back to the whole path when there is no segment to take.
 */
export function presetPathLabel(path: string): string {
  const segments = path.split(/[\\/]/).filter((s) => s !== '');
  return segments[segments.length - 1] ?? path;
}

/**
 * One line naming a preset, as the dropdown shows it.
 *
 * Directory first, then what makes two presets on the same directory
 * different: the tools, the branch, the host. The prompt is deliberately last
 * and truncated — it is the longest field and the least scannable.
 */
export function describePreset(preset: SessionPreset): string {
  const parts = [presetPathLabel(preset.path), presetTools(preset).join(' + ')];
  if (preset.branch) parts.push(`⑂ ${preset.branch}`);
  if (preset.remote_host) parts.push(`⇄ ${preset.remote_host}`);
  if (preset.prompt) parts.push(`“${truncate(preset.prompt, PROMPT_LABEL_LEN)}”`);
  return parts.filter((p) => p !== '').join(' · ');
}

/** How much of a prompt fits on a dropdown row before it stops being scannable. */
const PROMPT_LABEL_LEN = 48;

function truncate(text: string, max: number): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const chars = [...collapsed];
  return chars.length <= max ? collapsed : `${chars.slice(0, max - 1).join('')}…`;
}

/** One scope's presets, most recently used first. Never rejects — an empty list is a working modal. */
export async function loadPresets(scope: PresetScope): Promise<SessionPreset[]> {
  try {
    const presets = await invoke<SessionPreset[]>('list_session_presets', { scope });
    return Array.isArray(presets) ? presets : [];
  } catch (err) {
    logRejection('list_session_presets')(err);
    return [];
  }
}

/**
 * Remember a configuration. Fire-and-forget: the session has already started,
 * and a failed *memory* of it must not surface as a failed launch.
 */
export function recordPreset(preset: NewSessionPreset): void {
  invoke('record_session_preset', { preset }).catch(logRejection('record_session_preset'));
}

/** Forget one. Resolves whether the row went. */
export async function forgetPreset(id: number): Promise<boolean> {
  try {
    return await invoke<boolean>('delete_session_preset', { id });
  } catch (err) {
    logRejection('delete_session_preset')(err);
    return false;
  }
}
