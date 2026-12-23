// `@tauri-apps/plugin-dialog` over the host: only the native side can
// show a real file picker. The front end uses `open` and `save`
// (`directory`/`multiple`/`defaultPath`/`filters`/`title` options);
// `message`/`ask`/`confirm` have no prod call sites but ride the same
// host seam.
import { invoke } from './core';

export interface DialogFilter {
  name: string;
  extensions: string[];
}

export interface OpenDialogOptions {
  directory?: boolean;
  multiple?: boolean;
  defaultPath?: string;
  title?: string;
  filters?: DialogFilter[];
}

export type OpenDialogReturn<T extends OpenDialogOptions> = T['multiple'] extends true
  ? string[] | null
  : string | null;

export interface SaveDialogOptions {
  defaultPath?: string;
  title?: string;
  filters?: DialogFilter[];
}

export interface MessageDialogOptions {
  title?: string;
  kind?: 'info' | 'warning' | 'error';
  okLabel?: string;
  cancelLabel?: string;
}

type ConfirmDialogOptions = MessageDialogOptions;

export async function open<T extends OpenDialogOptions>(
  options: T = {} as T,
): Promise<OpenDialogReturn<T>> {
  return invoke<OpenDialogReturn<T>>('plugin:dialog|open', { options });
}

export async function save(options: SaveDialogOptions = {}): Promise<string | null> {
  return invoke<string | null>('plugin:dialog|save', { options });
}

export async function message(
  text: string,
  options: MessageDialogOptions = {},
): Promise<string> {
  return invoke<string>('plugin:dialog|message', { message: text, options });
}

export async function ask(text: string, options: ConfirmDialogOptions = {}): Promise<boolean> {
  return invoke<boolean>('plugin:dialog|ask', { message: text, options });
}

export async function confirm(
  text: string,
  options: ConfirmDialogOptions = {},
): Promise<boolean> {
  return invoke<boolean>('plugin:dialog|confirm', { message: text, options });
}
