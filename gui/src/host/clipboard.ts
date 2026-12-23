// `@tauri-apps/plugin-clipboard-manager`. Text goes through
// `navigator.clipboard` first (a secure context at 127.0.0.1) and falls
// back to the host, which owns the real clipboard. `readImage` returns an
// object shaped like Tauri's `Image` — `{rgba(), size(), close()}` —
// built from `navigator.clipboard.read()` data; that is the exact
// consumer shape in `lib/terminalIo.ts` (`img.rgba()`, `img.size()`,
// then `img.close()` in a `finally`). The host's `read_image` arm is the
// fallback below when the web clipboard read fails: it asks the helper
// for the pasteboard PNG and answers `{rgba, width, height}` (base64
// RGBA), decoded here. The web path stays first because the helper arm
// needs the native window attached.
import { invoke } from './core';

export interface ClipboardImageSize {
  width: number;
  height: number;
}

/** The Tauri-`Image`-shaped object `readImage` resolves to. */
export interface ClipboardImage {
  rgba(): Promise<Uint8Array>;
  size(): Promise<ClipboardImageSize>;
  /** The compressed bytes to upload, when the source had them. */
  encoded?: () => Promise<Uint8Array>;
  close(): Promise<void>;
}

/**
 * Turn decoded pixels into the Tauri-Image shape. Pure, so the reshape is
 * testable without jsdom's (absent) canvas backend: `readImage` below
 * feeds it RGBA bytes from `createImageBitmap` + canvas, tests feed it
 * literal bytes.
 *
 * Premultiplied-alpha loss: canvas `getImageData` returns non-premultiplied
 * RGBA, but the browser composites the bitmap through its premultiplied
 * backing store first, so semi-transparent pixels lose color precision
 * (RGB is quantized by alpha). Tauri's native `Image::rgba()` has no such
 * loss; the values here are what the web canvas could recover.
 */
export function imageFromRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
): ClipboardImage {
  return {
    async rgba(): Promise<Uint8Array> {
      return rgba;
    },
    async size(): Promise<ClipboardImageSize> {
      return { width, height };
    },
    async close(): Promise<void> {},
  };
}

async function decodeImage(blob: Blob): Promise<ClipboardImage> {
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('clipboard image decode: no 2d context');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    return imageFromRgba(new Uint8Array(pixels.data), bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

/** The host's raw body cap (`GUI_HTTP_BODY_MAX_BYTES`). */
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/**
 * `blob` itself when it is a PNG the host accepts, else a JPEG of it: a
 * full-screen Retina PNG with a photo in it can be over the cap.
 */
async function encodeForUpload(blob: Blob): Promise<Uint8Array> {
  if (blob.type === 'image/png' && blob.size <= MAX_UPLOAD_BYTES) {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('clipboard image encode: no 2d context');
    // JPEG has no alpha; without this, transparent pixels turn black.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const jpeg = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', 0.9);
    });
    if (!jpeg) throw new Error('clipboard image encode failed');
    return new Uint8Array(await jpeg.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

export async function readImage(): Promise<ClipboardImage> {
  const clipboard = navigator.clipboard;
  if (clipboard && typeof clipboard.read === 'function') {
    try {
      const items = await clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (!type) continue;
        const blob = await item.getType(type);
        const image = await decodeImage(blob);
        image.encoded = () => encodeForUpload(blob);
        return image;
      }
    } catch {
      // Denied or unavailable: fall through to the host arm below.
    }
  }
  // Host fallback. The server arm answers `{rgba, width, height}` from
  // the helper's PNG when it has one; any failure (no helper, no image)
  // is swallowed so the caller still sees the web-API error shape,
  // `no image on the clipboard`.
  try {
    const host = await invoke<{ png?: string; rgba?: string; width?: number; height?: number } | null>(
      'plugin:clipboard-manager|read_image',
      {},
    );
    if (host && typeof host.rgba === 'string' && typeof host.width === 'number' && typeof host.height === 'number') {
      const bytes = Uint8Array.from(atob(host.rgba), (c) => c.charCodeAt(0));
      const image = imageFromRgba(bytes, host.width, host.height);
      const { png } = host;
      if (typeof png === 'string') {
        const raw = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        image.encoded = () => encodeForUpload(new Blob([raw], { type: 'image/png' }));
      }
      return image;
    }
  } catch {
    // Swallowed: any host refusal still surfaces as
    // `no image on the clipboard` below.
  }
  throw new Error('no image on the clipboard');
}

export async function writeText(text: string): Promise<void> {
  const clipboard = navigator.clipboard;
  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(text);
      return;
    } catch {
      // Falls through: no permission or no gesture.
    }
  }
  await invoke('plugin:clipboard-manager|write_text', { text });
}

export async function readText(): Promise<string> {
  const clipboard = navigator.clipboard;
  if (clipboard && typeof clipboard.readText === 'function') {
    try {
      return await clipboard.readText();
    } catch {
      // Falls through.
    }
  }
  return invoke<string>('plugin:clipboard-manager|read_text', {});
}
