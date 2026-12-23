// `@tauri-apps/api/window` reduced to what the front end uses:
// `getCurrentWindow().label` (`lib/appWindow.ts`, which tolerates a
// missing label) and `.setTitle()` (`hooks/useWindowTitle.ts`).
import { invoke } from './core';
import { windowLabel } from './transport';

export interface CurrentWindow {
  label: string;
  setTitle(title: string): Promise<void>;
}

export function getCurrentWindow(): CurrentWindow {
  const label = windowLabel() || 'main';
  return {
    label,
    async setTitle(title: string): Promise<void> {
      await invoke('host:window_set_title', { label, title });
    },
  };
}
