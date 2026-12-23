// Uint8Array.fromBase64 (TC39 proposal, shipped in recent WebKit) decodes
// in one call. Fallback is a per-byte charCodeAt loop on the WebView main
// thread, competing with React/xterm rendering at up to ~8 MB/s from the
// PTY emitter. Probed once at module load, not per chunk.
const nativeFromBase64 = (
  Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }
).fromBase64?.bind(Uint8Array);

/**
 * Decode a base64 (standard alphabet) string into the raw byte array. Shared by the
 * `pty_output` event stream and the reattach replay, which must decode identically.
 */
export function base64ToBytes(b64: string): Uint8Array {
  if (nativeFromBase64) return nativeFromBase64(b64);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}
