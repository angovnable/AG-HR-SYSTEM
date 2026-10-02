/**
 * Phase 22 (FR-BRD-03) — brand colour helpers (pure, unit-tested).
 *
 * The brand colour is used as a header band with white text on it, and as
 * coloured text on white. Contrast between two colours is symmetric, so one
 * ratio against white covers both uses: it must reach WCAG AA for normal text
 * (4.5 : 1).
 */

/** Default palette value, used when an organisation has not chosen a colour. */
export const DEFAULT_BRAND_COLOR = "#1F4E5F";

/** WCAG AA contrast for normal-size text. */
export const MIN_CONTRAST = 4.5;

const HEX = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: string | null | undefined): value is string {
  return !!value && HEX.test(value);
}

/** Normalise user input ("1f4e5f", "#1f4e5f ") to "#1F4E5F"; null if invalid. */
export function normalizeHex(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  const withHash = trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
  return HEX.test(withHash) ? withHash.toUpperCase() : null;
}

/** The colour to actually draw with: the saved one if valid, else the default. */
export function resolveBrandColor(value: string | null | undefined): string {
  return normalizeHex(value) ?? DEFAULT_BRAND_COLOR;
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance of a #RRGGBB colour. */
export function relativeLuminance(hex: string): number {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two #RRGGBB colours (1 – 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

export type ColorCheck =
  | { ok: true; ratio: number }
  | { ok: false; ratio: number | null; error: string };

/** Valid hex AND readable with white (header text) / on white (coloured text). */
export function checkBrandColor(input: string | null | undefined): ColorCheck {
  const hex = normalizeHex(input);
  if (!hex) return { ok: false, ratio: null, error: "Enter a colour like #1F4E5F." };
  const ratio = contrastRatio(hex, "#FFFFFF");
  if (ratio < MIN_CONTRAST) {
    return {
      ok: false,
      ratio,
      error: `This colour is too light to read with white text (contrast ${ratio.toFixed(1)}:1, needs ${MIN_CONTRAST}:1). Pick a darker shade.`,
    };
  }
  return { ok: true, ratio };
}
