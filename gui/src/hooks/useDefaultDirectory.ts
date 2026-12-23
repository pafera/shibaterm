import { useEffect } from 'react';
import { homeDir } from '@tauri-apps/api/path';

/**
 * Seed a "new session" modal's path field: `initialPath` if the caller gave
 * one (a sidebar row's "New session here"), otherwise the user's home
 * directory. Shared by `NewSessionModal` and `FanOutModal`, which opened on
 * identical logic duplicated byte for byte.
 */
export function useDefaultDirectory(
  initialPath: string | undefined,
  setPath: (path: string) => void,
): void {
  useEffect(() => {
    if (initialPath) {
      setPath(initialPath);
      return;
    }
    let cancelled = false;
    homeDir()
      .then((dir) => {
        if (!cancelled) setPath(dir);
      })
      .catch(() => {
        if (!cancelled) setPath('');
      });
    return () => {
      cancelled = true;
    };
  }, [initialPath, setPath]);
}
