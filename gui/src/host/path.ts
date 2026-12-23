// `@tauri-apps/api/path`: `homeDir` is the only function the front end
// imports from here (`hooks/useStartShellTab.ts`, `hooks/useWindowTitle.ts`).
import { invoke } from './core';

export async function homeDir(): Promise<string> {
  return invoke<string>('host:path_home_dir');
}
