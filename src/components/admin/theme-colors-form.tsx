"use client";

import { useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { updateThemeColors } from "@/lib/branding/actions";
import { checkTheme, DEFAULT_THEME, resolveTheme, themeVariables, type ThemeColors } from "@/lib/branding/theme";
import { normalizeHex } from "@/lib/branding/color";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

type Key = keyof ThemeColors;

const FIELDS: { key: Key; label: string; help: string }[] = [
  {
    key: "primary",
    label: "Primary colour",
    help: "Main buttons, headers and the active menu item. Also the colour of the payslip header.",
  },
  {
    key: "secondary",
    label: "Secondary colour",
    help: "Secondary buttons and soft backgrounds. Text on it switches between white and dark automatically.",
  },
  {
    key: "accent",
    label: "Complement (accent) colour",
    help: "Links, the focus outline on fields and small highlights. It is used as text, so it must stay readable on white.",
  },
];

/**
 * Change request 7 — the organisation's three theme colours, with a live
 * preview that uses the very same CSS variables the real app does. Leaving a
 * field empty uses the platform default for that colour. Readability rules are
 * checked as you type (and again on the server when saving).
 */
export function ThemeColorsForm({
  initial,
}: {
  initial: { primary: string | null; secondary: string | null; accent: string | null };
}) {
  const router = useRouter();
  const [values, setValues] = useState<Record<Key, string>>({
    primary: initial.primary ?? "",
    secondary: initial.secondary ?? "",
    accent: initial.accent ?? "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<Partial<Record<Key, string>>>({});
  const [message, setMessage] = useState<string | null>(null);

  const check = checkTheme(values);
  const errors = { ...serverErrors, ...check.errors };

  // The preview shows each valid colour; an empty or rejected one shows the default.
  const previewTheme = resolveTheme({
    primary: check.errors.primary ? null : values.primary,
    secondary: check.errors.secondary ? null : values.secondary,
    accent: check.errors.accent ? null : values.accent,
  });
  const previewStyle = themeVariables(previewTheme) as CSSProperties;

  function setValue(key: Key, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setServerErrors((e) => ({ ...e, [key]: undefined }));
    setMessage(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSaving(true);
    const result = await updateThemeColors(values);
    setSaving(false);
    if (!result.ok) {
      setError(result.error);
      setServerErrors(result.fieldErrors ?? {});
      return;
    }
    setMessage("Theme saved. Everyone in your organisation now sees these colours.");
    router.refresh();
  }

  return (
    <Card className="space-y-5">
      <div>
        <p className="text-sm font-medium">Theme colours</p>
        <p className="text-xs text-muted">
          Choose three colours for your organisation. They are applied across the whole app for all your staff. Status
          colours (green, amber, red) stay the same so they keep their meaning.
        </p>
      </div>

      {message && <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">{message}</p>}
      {error && <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{error}</p>}

      {/* Live preview — same variables and utility classes as the real UI. */}
      <div style={previewStyle} className="overflow-hidden rounded-lg border border-border">
        <div className="bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground">Your organisation</div>
        <div className="space-y-3 bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
              Primary action
            </span>
            <span className="inline-flex h-10 items-center rounded-lg border border-border bg-secondary px-4 text-sm font-medium text-secondary-foreground">
              Secondary action
            </span>
          </div>
          <p className="text-sm">
            This is a paragraph with a <span className="font-medium text-accent underline">link in the accent colour</span>.
          </p>
          <span className="inline-flex h-10 w-48 items-center rounded-lg border-2 border-accent px-3 text-sm text-muted">
            Focused field
          </span>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        {FIELDS.map(({ key, label, help }) => {
          const trimmed = values[key].trim();
          const pickerValue = (normalizeHex(trimmed) ?? DEFAULT_THEME[key]).toLowerCase();
          return (
            <div key={key}>
              <Label htmlFor={`theme-${key}`}>{label}</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label={`Pick ${label.toLowerCase()}`}
                  value={pickerValue}
                  onChange={(e) => setValue(key, e.target.value.toUpperCase())}
                  className="h-10 w-12 cursor-pointer rounded-lg border border-border bg-surface p-1"
                />
                <Input
                  id={`theme-${key}`}
                  value={values[key]}
                  placeholder={DEFAULT_THEME[key]}
                  maxLength={7}
                  onChange={(e) => setValue(key, e.target.value)}
                  className="max-w-[140px] font-mono"
                />
                {trimmed !== "" && (
                  <Button type="button" variant="ghost" onClick={() => setValue(key, "")}>
                    Use default
                  </Button>
                )}
              </div>
              {errors[key] ? (
                <p className="mt-1 text-xs text-status-red">{errors[key]}</p>
              ) : (
                <p className="mt-1 text-xs text-muted">{trimmed === "" ? `Using the default. ${help}` : help}</p>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={saving} disabled={!check.ok}>
            Save theme
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={() => {
              setValues({ primary: "", secondary: "", accent: "" });
              setServerErrors({});
              setMessage(null);
            }}
          >
            Reset all to default
          </Button>
        </div>
      </form>
    </Card>
  );
}
