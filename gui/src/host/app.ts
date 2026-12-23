// `@tauri-apps/api/app`: the version string, from the host.
import { invoke } from './core';

export async function getVersion(): Promise<string> {
  return invoke<string>('host:app_version');
}
