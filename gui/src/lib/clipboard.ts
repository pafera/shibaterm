import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { notifyCopied } from './notifications';
import { logRejection } from './diagnosticLog';

/**
 * Copy `text` and confirm it in a banner. One helper rather than repeating
 * `writeText().then(notifyCopied)` everywhere: without a `.catch`, a failed
 * write silently reports success. Rejection goes to the session log, not a
 * banner — there's nothing the user can do about it, and the missing
 * confirmation is already the signal.
 */
export function copyToClipboard(text: string): void {
  writeText(text)
    .then(() => notifyCopied(text))
    .catch(logRejection('clipboard_write'));
}
