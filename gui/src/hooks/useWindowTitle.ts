import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { homeDir } from '@tauri-apps/api/path';
import { useDomainStore } from '../stores/domain';
import { useUiStore } from '../stores/ui';
import { indexById } from '../lib/byId';
import { deriveSelectedProjectId } from '../lib/selection';
import { formatWindowTitle } from '../lib/windowTitle';
import { logRejection } from '../lib/diagnosticLog';

export function useWindowTitle(): void {
  const selection = useUiStore((s) => s.selection);
  // The derived project, not the raw arrays: `sessions` takes a new identity on
  // every field change of any session, and the title cannot change for any of
  // them.
  const project = useDomainStore((s) => {
    const id = deriveSelectedProjectId(selection, s.sessions, s.supportingTerminals);
    return id == null ? null : (indexById(s.projects).get(id) ?? null);
  });

  const [home, setHome] = useState<string>('');
  // Most session/project updates don't touch the selected project's name, so
  // most passes through this effect recompute the same title — skip the IPC
  // when it hasn't changed rather than re-setting it on every store tick.
  const lastTitleRef = useRef<string | null>(null);

  useEffect(() => {
    homeDir().then(setHome).catch(logRejection('window_title_home_dir'));
  }, []);

  useEffect(() => {
    const title = formatWindowTitle(project, home);
    if (title === lastTitleRef.current) return;
    lastTitleRef.current = title;
    getCurrentWindow().setTitle(title).catch(logRejection('window_title_set'));
  }, [project, home]);
}
