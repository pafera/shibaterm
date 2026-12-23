import { describe, expect, it } from 'vitest';
import shared from '../../shared/runtime-constants.json';
// Read as text: the CSP is a constant of the server that serves this page.
import serverSource from '../../../src/host/server.shiba?raw';
import {
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_MANIFEST_URL,
  dismissalHintId,
  isCheckDue,
  isNewerVersion,
  isPlaceholderOrigin,
  noticeFor,
  parseManifest,
} from './updateCheck';

const csp = serverSource.match(/pub const CSP: &str = "([^"]+)"/)?.[1] ?? '';

describe('isNewerVersion', () => {
  it('compares segments numerically, not as strings', () => {
    // The case a lexicographic compare gets backwards, and the reason this
    // function exists rather than a `>` on two strings.
    expect(isNewerVersion('0.2.10', '0.2.9')).toBe(true);
    expect(isNewerVersion('0.2.9', '0.2.10')).toBe(false);
  });

  it('treats an absent trailing segment as zero', () => {
    expect(isNewerVersion('0.3', '0.3.0')).toBe(false);
    expect(isNewerVersion('0.3.1', '0.3')).toBe(true);
  });

  it('is false for the same version', () => {
    expect(isNewerVersion('1.0.0', '1.0.0')).toBe(false);
  });

  it('is false for an older one', () => {
    expect(isNewerVersion('0.1.0', '0.2.7')).toBe(false);
  });

  it('refuses anything that is not a dotted number', () => {
    // Remote input. "Not newer" is the only safe reading of a value we cannot
    // interpret — the alternative is telling the user to chase a release that
    // may not exist.
    for (const bad of ['v1.0.0', '1.0.0-beta', '', 'latest', '1.0.0; rm -rf /']) {
      expect(isNewerVersion(bad, '0.2.7')).toBe(false);
    }
  });
});

describe('parseManifest', () => {
  it('accepts the minimal document', () => {
    expect(parseManifest({ version: '0.3.0' })).toEqual({ version: '0.3.0' });
  });

  it('keeps an https notes url', () => {
    expect(parseManifest({ version: '0.3.0', notes_url: 'https://example.org/notes' })).toEqual({
      version: '0.3.0',
      notes_url: 'https://example.org/notes',
    });
  });

  it('drops a notes url that is not https', () => {
    // It becomes the argument to `openUrl`, which hands it to the OS handler.
    // `file:`, `javascript:` and friends have no business reaching that.
    for (const url of ['http://example.org', 'javascript:alert(1)', 'file:///etc/passwd', 'nope']) {
      expect(parseManifest({ version: '0.3.0', notes_url: url })).toEqual({ version: '0.3.0' });
    }
  });

  it('returns null for anything that is not a versioned object', () => {
    for (const bad of [null, 42, 'hello', [], {}, { version: 5 }, { version: 'v2' }]) {
      expect(parseManifest(bad)).toBeNull();
    }
  });

  it('ignores extra fields rather than failing on them', () => {
    // Forward compatibility in the direction that matters: a manifest that
    // grows a field must not stop old builds from reading the version.
    expect(parseManifest({ version: '0.3.0', sha256: 'abc', channel: 'beta' })).toEqual({
      version: '0.3.0',
    });
  });
});

describe('isCheckDue', () => {
  const now = 1_700_000_000_000;

  it('is due when nothing has been recorded', () => {
    expect(isCheckDue(null, now)).toBe(true);
  });

  it('is not due inside the interval', () => {
    expect(isCheckDue(now - UPDATE_CHECK_INTERVAL_MS + 1, now)).toBe(false);
  });

  it('is due at exactly the interval', () => {
    expect(isCheckDue(now - UPDATE_CHECK_INTERVAL_MS, now)).toBe(true);
  });

  it('is due when the stamp is in the future', () => {
    // A clock that moved backwards would otherwise park the next check up to a
    // day out, which is indistinguishable from the feature being broken.
    expect(isCheckDue(now + 60_000, now)).toBe(true);
  });
});

describe('noticeFor', () => {
  const current = '0.2.7';

  it('is null with no manifest', () => {
    expect(noticeFor(null, current, [])).toBeNull();
  });

  it('is null when the remote version is not newer', () => {
    expect(noticeFor({ version: '0.2.7' }, current, [])).toBeNull();
  });

  it('reports a newer version', () => {
    expect(noticeFor({ version: '0.3.0' }, current, [])).toEqual({ version: '0.3.0' });
  });

  it('stays quiet once that version is dismissed', () => {
    expect(noticeFor({ version: '0.3.0' }, current, [dismissalHintId('0.3.0')])).toBeNull();
  });

  it('speaks again for a different version', () => {
    // The reason dismissal is per-version: one wave-away must not silence the
    // install forever.
    expect(noticeFor({ version: '0.4.0' }, current, [dismissalHintId('0.3.0')])).toEqual({
      version: '0.4.0',
    });
  });
});

describe('the update origin', () => {
  it('recognises the documentation host as "no channel configured"', () => {
    expect(isPlaceholderOrigin('https://updates.example.com/x.json')).toBe(true);
    expect(isPlaceholderOrigin('https://example.com/x.json')).toBe(true);
    expect(isPlaceholderOrigin('https://releases.shibaterm.dev/x.json')).toBe(false);
  });

  it('treats an unparseable url as unconfigured rather than as a target', () => {
    expect(isPlaceholderOrigin('not a url')).toBe(true);
  });

  /**
   * The invariant this whole feature rests on: the renderer may contact exactly
   * one host, and that host is the one the shared constant names.
   *
   * A test, because nothing else can fail when only one of the two files changes.
   */
  it('cspAllowsExactlyTheUpdateOrigin', () => {
    const connectSrc = csp
      .split(';')
      .map((d) => d.trim())
      .find((d) => d.startsWith('connect-src '));
    expect(connectSrc, `no connect-src directive in the CSP:\n${csp}`).toBeDefined();

    const sources = (connectSrc as string).slice('connect-src '.length).split(/\s+/);
    const remote = sources.filter((s) => s.startsWith('https://') || s.startsWith('http://'));

    // `http://ipc.localhost` is Tauri's own IPC transport on Windows, not a
    // network destination — it is the one http source allowed to be here.
    const external = remote.filter((s) => s !== 'http://ipc.localhost');
    // A placeholder host means no channel has been chosen, and the check does
    // not run at all — so the renderer must not be *permitted* to reach it
    // either. The permission arrives in the same change that picks the channel,
    // which is what makes this the whole invariant rather than half of it:
    // never a host the constant does not name, and never no host when it does.
    // Both origins the renderer may reach: the release channel, when one is
    // configured, and the rate card the price check reads on demand.
    const expected = [
      ...(isPlaceholderOrigin(UPDATE_MANIFEST_URL) ? [] : [new URL(UPDATE_MANIFEST_URL).origin]),
      new URL(shared.pricing_page_url).origin,
    ];
    expect(
      external,
      `connect-src must name exactly the origin in shared/runtime-constants.json ` +
        `(${expected.join(', ') || 'none — the manifest host is the placeholder sentinel'}). ` +
        `Change both together, or neither.`,
    ).toEqual(expected);
  });

  /**
   * `default-src 'self'` does not cover `base-uri`, `form-action`,
   * `object-src` or `frame-ancestors` — each falls back to "anything" when
   * absent. An HTML-injection foothold could otherwise plant a `<base href>`
   * and re-point every relative script URL in the document. Nothing in the app
   * needs any of the four, so they are all `'none'`, and this is what notices
   * if one is dropped while someone is editing the directive that *is* load-
   * bearing (`connect-src`, above).
   */
  it('closes the directives default-src does not cover', () => {
    const directives = new Map(
      csp
        .split(';')
        .map((d) => d.trim())
        .filter(Boolean)
        .map((d) => {
          const space = d.indexOf(' ');
          return space === -1 ? [d, ''] : [d.slice(0, space), d.slice(space + 1).trim()];
        }),
    );
    for (const name of ['base-uri', 'form-action', 'object-src', 'frame-ancestors']) {
      expect(directives.get(name), `${name} must be present and 'none'`).toBe("'none'");
    }
  });

  it('exposes the shared declaration rather than a second copy of it', () => {
    expect(UPDATE_MANIFEST_URL).toBe(shared.update_manifest_url);
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(shared.update_check_interval_hours * 3_600_000);
  });
});
