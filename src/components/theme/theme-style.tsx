import { themeCss, type ThemeColors } from "@/lib/branding/theme";

/**
 * Applies an organisation's theme to everything rendered beneath the layout
 * that mounts it: one :root rule overriding the CSS variables declared in
 * globals.css, so every `bg-primary`, `text-accent`, `bg-secondary` ... in the
 * app picks the organisation's colours up with no per-component code.
 *
 * Rendered on the server inside the layout, so the first paint already has the
 * right colours (no flash of the default teal). The CSS is built only from
 * validated #RRGGBB values (see themeCss), so it is safe to inline.
 */
export function ThemeStyle({ theme }: { theme: ThemeColors }) {
  return <style>{themeCss(theme)}</style>;
}
