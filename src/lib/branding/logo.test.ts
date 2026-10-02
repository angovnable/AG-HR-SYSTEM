import { describe, expect, it } from "vitest";
import { checkLogoFile, logoPath, MAX_LOGO_BYTES, otherLogoPath, readImageInfo } from "./logo";

function png(width: number, height: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(33 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12); // IHDR
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** SOI, an APP0 segment, then SOF0 carrying the size. */
function jpeg(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(2 + 18 + 19);
  const view = new DataView(bytes.buffer);
  bytes.set([0xff, 0xd8], 0);
  bytes.set([0xff, 0xe0], 2);
  view.setUint16(4, 16);
  bytes.set([0xff, 0xc0], 20);
  view.setUint16(22, 17);
  bytes[24] = 8;
  view.setUint16(25, height);
  view.setUint16(27, width);
  return bytes;
}

describe("readImageInfo", () => {
  it("reads PNG size", () => {
    expect(readImageInfo(png(200, 80))).toEqual({ type: "png", width: 200, height: 80 });
  });
  it("reads JPEG size past other segments", () => {
    expect(readImageInfo(jpeg(300, 120))).toEqual({ type: "jpg", width: 300, height: 120 });
  });
  it("rejects other formats and junk", () => {
    expect(readImageInfo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageInfo(new TextEncoder().encode("RIFF....WEBPVP8 "))).toBeNull();
    expect(readImageInfo(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(readImageInfo(new Uint8Array(0))).toBeNull();
  });
});

describe("checkLogoFile", () => {
  it("accepts a normal logo", () => {
    expect(checkLogoFile(png(256, 256)).ok).toBe(true);
    expect(checkLogoFile(jpeg(600, 200)).ok).toBe(true);
  });
  it("rejects an oversized file", () => {
    const r = checkLogoFile(png(256, 256, MAX_LOGO_BYTES));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/2 MB/);
  });
  it("rejects wrong type with a clear message", () => {
    const r = checkLogoFile(new TextEncoder().encode("GIF89a......"));
    expect(r).toEqual({ ok: false, error: "Only PNG and JPEG images are accepted." });
  });
  it("rejects tiny, huge and sliver images", () => {
    expect(checkLogoFile(png(10, 10)).ok).toBe(false);
    expect(checkLogoFile(png(5000, 5000)).ok).toBe(false);
    expect(checkLogoFile(png(3000, 100)).ok).toBe(false);
  });
});

describe("paths", () => {
  it("builds the per-organisation object path", () => {
    expect(logoPath("org-1", "png")).toBe("org-1/logo.png");
    expect(otherLogoPath("org-1", "png")).toBe("org-1/logo.jpg");
  });
});
