// Scheme guard for links clicked in terminal output. Output is
// attacker-influenced (cloned repo filenames, build tool paths, AI CLI
// messages); the click handler hands the matched string to `openUrl()`,
// which delegates to the OS and would happily dispatch `file://`, `smb://`,
// or a third-party app scheme.
//
// `WebLinksAddon`'s matcher is HTTP(S)-only today, but that guarantee lives
// in a third-party regex while the consequence (an OS-level open) is ours —
// asserting the scheme here pins the invariant next to the code depending on it.
const ALLOWED_PROTOCOLS = ['http:', 'https:'];

export interface SafeLinkOptions {
  /** Also accept `file:` — the `terminal_permissions.allow_file_links` setting. */
  allowFile?: boolean;
}

export function isSafeTerminalLink(uri: string, options?: SafeLinkOptions): boolean {
  let protocol: string;
  try {
    protocol = new URL(uri).protocol;
  } catch {
    // Not parseable as an absolute URL — there is nothing safe to hand the OS.
    return false;
  }
  if (options?.allowFile && protocol === 'file:') return true;
  return ALLOWED_PROTOCOLS.includes(protocol);
}
