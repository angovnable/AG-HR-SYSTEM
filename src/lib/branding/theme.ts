import { contrastRatio, DEFAULT_BRAND_COLOR, MIN_CONTRAST, normalizeHex } from "./color";

/**
 * Organisation theme (change request 7) — pure, unit-tested.
 *
 * Three colours per organisation, applied across the whole interface through
 * CSS variables (see globals.css and <ThemeStyle>):
 *   primary    main buttons, headers, active navigation (and the payslip header)
 *   secondary  secondary buttons / soft backgrounds
 *   accent     the "complement": links, focus rings, highlights
 * Status colours (green / amber / red) are NOT part of the theme.
 *
 * Only validated #RRGGBB strings ever reach the generated CSS, so nothing a
 * user types can inject markup or extra declarations.
 */

export type ThemeColors = { primary: string; secondary: string; accent: string };

export const DEFAULT_THEME: ThemeColors = {
  primary: DEFAULT_BRAND_COLOR, // #1F4E5F, the teal the client approved
  secondary: "#E3EEF1", // a light tint of it
  accent: "#2B7A93", // a lighter teal that still reads as text on white
};

const NEAR_BLACK = "#1A1F2B"; // the app's foreground colour
const WHITE = "#FFFFFF";

/** The saved colours, with the default for any that is missing or malformed. */
export function resolveTheme(saved: {
  primary?: string | null;
  secondary?: string | null;
  accent?: string | null;
}): ThemeColors {
  return {
    primary: normalizeHex(saved.primary) ?? DEFAULT_THEME.primary,
    secondary: normalizeHex(saved.secondary) ?? DEFAULT_THEME.secondary,
    accent: normalizeHex(saved.accent) ?? DEFAULT_THEME.accent,
  };
}

function toRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function toHex([r, g, b]: [number, number, number]): string {
  const part = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

/** Mix a colour towards black by `amount` (0–1) — used for hover states. */
export function darken(hex: string, amount: number): string {
  const [r, g, b] = toRgb(hex);
  return toHex([r * (1 - amount), g * (1 - amount), b * (1 - amount)]);
}

/** White or near-black, whichever reads better on `background`. */
export function readableOn(background: string): string {
  return contrastRatio(background, WHITE) >= contrastRatio(background, NEAR_BLACK) ? WHITE : NEAR_BLACK;
}

/** The CSS custom properties for a theme, ready to put in a :root rule. */
export function themeVariables(theme: ThemeColors): Record<string, string> {
  return {
    "--color-primary": theme.primary,
    "--color-primary-hover": darken(theme.primary, 0.2),
    "--color-primary-foreground": readableOn(theme.primary),
    "--color-secondary": theme.secondary,
    "--color-secondary-hover": darken(theme.secondary, 0.07),
    "--color-secondary-foreground": readableOn(theme.secondary),
    "--color-accent": theme.accent,
    "--color-accent-hover": darken(theme.accent, 0.2),
    "--color-accent-foreground": readableOn(theme.accent),
  };
}

/** `:root{--color-primary:#1F4E5F;...}` — values are validated hex only. */
export function themeCss(theme: ThemeColors): string {
  const body = Object.entries(themeVariables(theme))
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  return `:root{${body}}`;
}

export type ThemeFieldErrors = Partial<Record<keyof ThemeColors, string>>;

/** Smallest contrast between the secondary colour and the white cards it sits on, so buttons don't vanish. */
export const MIN_SECONDARY_SEPARATION = 1.1;

/**
 * Readability rules, per colour:
 *  - primary:   white text sits on it (headers, buttons, payslip band)  -> >= 4.5:1 with white
 *  - accent:    it is used AS text/links on white cards                  -> >= 4.5:1 with white
 *  - secondary: its text colour is chosen automatically, so only require that
 *               one of white / near-black reaches 4.5:1 on it, and that it is
 *               distinguishable from the white cards around it.
 * An empty value means "use the default" and is always acceptable.
 */
export function checkTheme(input: { primary: string; secondary: string; accent: string }): {
  ok: boolean;
  errors: ThemeFieldErrors;
} {
  const errors: ThemeFieldErrors = {};

  const check = (key: keyof ThemeColors, raw: string, rule: (hex: string) => string | null) => {
    if (raw.trim() === "") return;
    const hex = normalizeHex(raw);
    if (!hex) {
      errors[key] = "Enter a colour like #1F4E5F.";
      return;
    }
    const problem = rule(hex);
    if (problem) errors[key] = problem;
  };

  check("primary", input.primary, (hex) => {
    const ratio = contrastRatio(hex, WHITE);
    return ratio < MIN_CONTRAST
      ? `Too light for white text on it (contrast ${ratio.toFixed(1)}:1, needs ${MIN_CONTRAST}:1). Pick a darker shade.`
      : null;
  });

  check("accent", input.accent, (hex) => {
    const ratio = contrastRatio(hex, WHITE);
    return ratio < MIN_CONTRAST
      ? `Links in this colour would be hard to read on white (contrast ${ratio.toFixed(1)}:1, needs ${MIN_CONTRAST}:1). Pick a darker shade.`
      : null;
  });

  check("secondary", input.secondary, (hex) => {
    const best = Math.max(contrastRatio(hex, WHITE), contrastRatio(hex, NEAR_BLACK));
    if (best < MIN_CONTRAST) {
      return `Text on this colour would be hard to read (best contrast ${best.toFixed(1)}:1). Pick a lighter or darker shade.`;
    }
    if (contrastRatio(hex, WHITE) < MIN_SECONDARY_SEPARATION) {
      return "Too close to white — secondary buttons would blend into the page. Pick a slightly stronger colour.";
    }
    return null;
  });

  return { ok: Object.keys(errors).length === 0, errors };
}
