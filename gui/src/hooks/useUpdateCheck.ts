import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { useDomainStore } from '../stores/domain';
import { isMainWindow } from '../lib/appWindow';
import { logRejection } from '../lib/diagnosticLog';
import {
  UPDATE_MANIFEST_URL,
  dismissalHintId,
  isCheckDue,
  isPlaceholderOrigin,
  noticeFor,
  parseManifest,
  type UpdateManifest,
  type UpdateNotice,
} from '../lib/updateCheck';

/**
 * The only network call ShibaTerm makes, and everything that decides whether
 * to make it.
 *
 * - **Off means off.** `check_enabled = false` short-circuits before the
 *   fetch, not after.
 * - **Main window only.** `open_new_window` can put several renderers on one
 *   machine; each would otherwise duplicate the daily check.
 * - **At most once a day, per machine.** Last-check stamp lives in
 *   `localStorage`, not config, so it can't travel through settings export.
 * - **A failure is silence.** No banner, no error toast — the user didn't
 *   ask, so nothing says the answer was unavailable.
 */

/** Where the last-check timestamp lives. Not in config: see the note above. */
const LAST_CHECK_KEY = 'shibaterm.updateCheck.lastMs';

/** Reading `localStorage` can throw in a privacy-restricted webview. */
function readLastCheck(): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_CHECK_KEY);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null; // `isCheckDue` reads unknown as "ask now" — harmless direction
  }
}

function writeLastCheck(nowMs: number): void {
  try {
    window.localStorage.setItem(LAST_CHECK_KEY, String(nowMs));
  } catch {
    // The check simply runs again next launch.
  }
}

/**
 * Fetch and parse the manifest, or resolve null. `AbortSignal.timeout` bounds
 * a hung request against a host that accepts connections and never answers.
 */
async function fetchManifest(): Promise<UpdateManifest | null> {
  try {
    const response = await fetch(UPDATE_MANIFEST_URL, {
      // No identifying data, no stale cached answer.
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    return parseManifest(await response.json());
  } catch {
    return null;
  }
}

export interface UpdateCheckResult {
  /** The line to show, or null when there is nothing to say. */
  notice: UpdateNotice | null;
  /** Hide this version's line for good. Persists through `dismissed_hints`. */
  dismiss: () => void;
}

export function useUpdateCheck(): UpdateCheckResult {
  const checkEnabled = useDomainStore((s) => s.updates.check_enabled);
  const appearance = useDomainStore((s) => s.appearance);
  const setAppearance = useDomainStore((s) => s.setAppearance);
  const [manifest, setManifest] = useState<UpdateManifest | null>(null);
  const [currentVersion, setCurrentVersion] = useState<string | null>(null);

  useEffect(() => {
    if (!checkEnabled) return;
    if (!isMainWindow()) return;
    // No release channel chosen — nothing to ask. Checked before the
    // interval so the sentinel build never writes a timestamp.
    if (isPlaceholderOrigin(UPDATE_MANIFEST_URL)) return;

    const now = Date.now();
    if (!isCheckDue(readLastCheck(), now)) return;

    let cancelled = false;
    void (async () => {
      const [version, fetched] = await Promise.all([
        getVersion().catch(() => null),
        fetchManifest(),
      ]);
      if (cancelled) return;
      // Stamped regardless of outcome, or a down host retries all window long.
      writeLastCheck(Date.now());
      setCurrentVersion(version);
      setManifest(fetched);
    })();
    return () => {
      cancelled = true;
    };
  }, [checkEnabled]);

  const notice =
    currentVersion === null
      ? null
      : noticeFor(manifest, currentVersion, appearance.dismissed_hints);

  const dismiss = useCallback(() => {
    if (notice === null) return;
    const hintId = dismissalHintId(notice.version);
    if (appearance.dismissed_hints.includes(hintId)) return;
    const next = { ...appearance, dismissed_hints: [...appearance.dismissed_hints, hintId] };
    // Optimistic — the line disappears on click, not on the round trip.
    setAppearance(next);
    invoke('save_appearance', { appearance: next }).catch(logRejection('save_appearance'));
  }, [notice, appearance, setAppearance]);

  return { notice, dismiss };
}
