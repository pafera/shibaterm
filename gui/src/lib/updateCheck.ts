import shared from '../../shared/runtime-constants.json';

/**
 * The passive update check: is there a newer ShibaTerm than the one running?
 * Nothing is downloaded and nothing self-modifies — the only network
 * destination is the single origin named by `update_manifest_url` in
 * `shared/runtime-constants.json`, which the CSP's `connect-src` names too.
 * While that value is the `example.com` sentinel the check is skipped and the
 * CSP names no external origin, so an unconfigured build cannot reach one.
 * Everything here is pure; the fetch lives in `useUpdateCheck`.
 */

/** The one origin the app may contact. Declared once; see the JSON's `_readme`. */
export const UPDATE_MANIFEST_URL: string = shared.update_manifest_url;

/** How long a fetched answer is reused before asking again. */
export const UPDATE_CHECK_INTERVAL_MS: number = shared.update_check_interval_hours * 3_600_000;

/**
 * Hosts that mean "no release channel has been chosen yet". `example.com` and
 * its subdomains are IANA-reserved for documentation, so the sentinel can't
 * accidentally resolve — letting Settings say "not configured" rather than
 * "the check failed", which are different facts.
 */
export function isPlaceholderOrigin(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname === 'example.com' || hostname.endsWith('.example.com');
  } catch {
    // An unparseable URL is not a configured channel either, and reporting it
    // as "not configured" is the same instruction to the user as the sentinel.
    return true;
  }
}

/** What the app is prepared to read out of the manifest. */
export interface UpdateManifest {
  /** Dotted release version, e.g. `"0.3.1"`. */
  version: string;
  /** Optional page describing the release. Opened in the user's browser. */
  notes_url?: string;
}

/**
 * Parse a fetched manifest, or null. Null rather than throwing, strict rather
 * than forgiving — this is remote input, and a malformed/hostile document must
 * produce "no answer", never a claim. `notes_url` is dropped unless `https:`,
 * since it ends up as the target of an `opener` call.
 */
export function parseManifest(raw: unknown): UpdateManifest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const version = record.version;
  if (typeof version !== 'string' || !isVersionLike(version)) return null;

  let notesUrl: string | undefined;
  if (typeof record.notes_url === 'string') {
    try {
      if (new URL(record.notes_url).protocol === 'https:') notesUrl = record.notes_url;
    } catch {
      // Left undefined: a release note nobody can open is not worth a link.
    }
  }
  return notesUrl === undefined ? { version } : { version, notes_url: notesUrl };
}

/** Digits and dots only, at least one digit, and short enough to be a version. */
function isVersionLike(value: string): boolean {
  return /^\d+(\.\d+)*$/.test(value) && value.length <= 32;
}

/**
 * Is `candidate` a strictly newer release than `current`? Numeric per-segment
 * (a string sort gets `0.2.10` vs `0.2.9` backwards); a missing trailing
 * segment counts as zero. Unparseable is "not newer" — a bad answer must fail
 * silent, not send the user looking for a version that doesn't exist.
 */
export function isNewerVersion(candidate: string, current: string): boolean {
  if (!isVersionLike(candidate) || !isVersionLike(current)) return false;
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left > right;
  }
  return false;
}

/**
 * The `dismissed_hints` id that hides the banner for one specific version.
 * Per-version on purpose — a single flag would mean dismissing 0.3.0 also
 * silences 0.4.0. Turning the check off entirely is a separate setting.
 */
export function dismissalHintId(version: string): string {
  return `update_available_${version}`;
}

/** Whether enough time has passed since `lastCheckedMs` to ask again. */
export function isCheckDue(lastCheckedMs: number | null, nowMs: number): boolean {
  if (lastCheckedMs === null) return true;
  // A clock that has moved backwards (a timezone fix, a suspended laptop)
  // would otherwise park the next check up to a day in the future. Treat any
  // future timestamp as "unknown" and ask now.
  if (lastCheckedMs > nowMs) return true;
  return nowMs - lastCheckedMs >= UPDATE_CHECK_INTERVAL_MS;
}

/** What the status bar should say, if anything. */
export interface UpdateNotice {
  version: string;
  notes_url?: string;
}

/**
 * Fold the manifest, the running version, and the user's dismissals into the
 * one question the UI asks: is there a line to show? Kept separate from the
 * fetch so the precedence — not newer, dismissed, show it — is pinned by
 * tests rather than by reading an effect.
 */
export function noticeFor(
  manifest: UpdateManifest | null,
  currentVersion: string,
  dismissedHints: readonly string[],
): UpdateNotice | null {
  if (manifest === null) return null;
  if (!isNewerVersion(manifest.version, currentVersion)) return null;
  if (dismissedHints.includes(dismissalHintId(manifest.version))) return null;
  return manifest.notes_url === undefined
    ? { version: manifest.version }
    : { version: manifest.version, notes_url: manifest.notes_url };
}
