// `@tauri-apps/plugin-opener`: the front end passes a bare URL string at
// both call sites (`lib/terminalInstance.ts`, `components/StatusBar.tsx`).
// The real plugin's `openUrl` also accepts a `URL` and an optional
// open-with application; forwarded as `{url, with}` when given.
import { invoke } from './core';

export async function openUrl(url: string | URL, openWith?: string): Promise<void> {
  const href = url instanceof URL ? url.href : url;
  await invoke('plugin:opener|open_url', openWith ? { url: href, with: openWith } : { url: href });
}
