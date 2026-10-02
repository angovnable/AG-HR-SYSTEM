/**
 * Phase 22 (FR-BRD-02/05) — logo validation (pure, unit-tested).
 *
 * The browser's declared MIME type and the bucket's allow-list are both
 * spoofable, so the server reads the file's real signature and dimensions.
 * Only PNG and JPEG are accepted: the PDF renderer does not reliably handle
 * SVG or WebP.
 */

export const LOGO_BUCKET = "organization-branding";
export const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
export const MIN_LOGO_SIDE = 32;
export const MAX_LOGO_SIDE = 4000;
/** Wide wordmarks are fine; a 20:1 sliver is almost certainly a mistake. */
export const MAX_LOGO_ASPECT = 6;

export type LogoType = "png" | "jpg";

export type LogoInfo = { type: LogoType; width: number; height: number };

/** `{org}/logo.png` or `{org}/logo.jpg`. */
export function logoPath(organizationId: string, type: LogoType): string {
  return `${organizationId}/logo.${type}`;
}

export function otherLogoPath(organizationId: string, type: LogoType): string {
  return logoPath(organizationId, type === "png" ? "jpg" : "png");
}

export function logoContentType(type: LogoType): string {
  return type === "png" ? "image/png" : "image/jpeg";
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Reads type + pixel size from the file header. Null if not a PNG/JPEG. */
export function readImageInfo(bytes: Uint8Array): LogoInfo | null {
  // PNG: 8-byte signature, then the IHDR chunk with big-endian width/height.
  if (bytes.length >= 24 && PNG_SIGNATURE.every((b, i) => bytes[i] === b)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]) !== "IHDR") return null;
    return { type: "png", width: view.getUint32(16), height: view.getUint32(20) };
  }

  // JPEG: FF D8, then marker segments until a Start-Of-Frame carries the size.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset += 1; // fill byte
        continue;
      }
      // Standalone markers have no length field.
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      if (length < 2) return null;
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) {
        if (offset + 9 > bytes.length) return null;
        return { type: "jpg", height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
      }
      offset += 2 + length;
    }
  }
  return null;
}

export type LogoCheck = { ok: true; info: LogoInfo } | { ok: false; error: string };

/** Full acceptance check: size cap, real type, sane dimensions. */
export function checkLogoFile(bytes: Uint8Array): LogoCheck {
  if (bytes.length === 0) return { ok: false, error: "The file is empty." };
  if (bytes.length > MAX_LOGO_BYTES) {
    return { ok: false, error: `The logo is too large (${(bytes.length / 1024 / 1024).toFixed(1)} MB). The limit is 2 MB.` };
  }
  const info = readImageInfo(bytes);
  if (!info) return { ok: false, error: "Only PNG and JPEG images are accepted." };

  const { width, height } = info;
  if (width < MIN_LOGO_SIDE || height < MIN_LOGO_SIDE) {
    return { ok: false, error: `The logo is too small (${width}×${height}). Use at least ${MIN_LOGO_SIDE}×${MIN_LOGO_SIDE} pixels.` };
  }
  if (width > MAX_LOGO_SIDE || height > MAX_LOGO_SIDE) {
    return { ok: false, error: `The logo is too large (${width}×${height}). Use at most ${MAX_LOGO_SIDE}×${MAX_LOGO_SIDE} pixels.` };
  }
  const aspect = Math.max(width, height) / Math.min(width, height);
  if (aspect > MAX_LOGO_ASPECT) {
    return { ok: false, error: `The logo's proportions look wrong (${width}×${height}). Use an image no more than ${MAX_LOGO_ASPECT} times wider than tall.` };
  }
  return { ok: true, info };
}

/** Quick pre-check in the browser, before uploading anything. */
export function checkLogoFileMeta(file: { size: number; type: string }): string | null {
  if (file.size > MAX_LOGO_BYTES) return "The logo is too large. The limit is 2 MB.";
  if (file.type !== "image/png" && file.type !== "image/jpeg") return "Only PNG and JPEG images are accepted.";
  return null;
}
