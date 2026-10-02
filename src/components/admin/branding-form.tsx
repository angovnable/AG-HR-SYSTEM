"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { confirmOrganizationLogo, removeOrganizationLogo, updateBrandingDetails } from "@/lib/branding/actions";
import { checkBrandColor, DEFAULT_BRAND_COLOR, normalizeHex, resolveBrandColor } from "@/lib/branding/color";
import { checkLogoFileMeta, LOGO_BUCKET, MAX_LOGO_BYTES } from "@/lib/branding/logo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { PayslipHeaderPreview } from "@/components/admin/payslip-header-preview";

/** FR-BRD-01..05 — logo, brand colour and address line on the Settings page. */
export function BrandingForm({
  organizationId,
  organizationName,
  initial,
}: {
  organizationId: string;
  organizationName: string;
  initial: { brandColor: string | null; addressLine: string | null; logoUrl: string | null };
}) {
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);

  const [color, setColor] = useState(initial.brandColor ?? "");
  const [address, setAddress] = useState(initial.addressLine ?? "");
  const [logoBusy, setLogoBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const trimmedColor = color.trim();
  const colorCheck = trimmedColor === "" ? null : checkBrandColor(trimmedColor);
  // Valid input previews live; an empty field means "default"; a rejected
  // colour keeps showing the last saved one.
  const previewColor = resolveBrandColor(
    trimmedColor === "" ? null : colorCheck?.ok ? trimmedColor : initial.brandColor,
  );
  const pickerValue = (normalizeHex(trimmedColor) ?? DEFAULT_BRAND_COLOR).toLowerCase();

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setLogoError(null);
    setMessage(null);

    const metaError = checkLogoFileMeta(file);
    if (metaError) {
      setLogoError(metaError);
      if (fileInput.current) fileInput.current.value = "";
      return;
    }

    setLogoBusy(true);
    // Straight to storage (RLS limits this to the admin's own organisation
    // folder). The server then validates the real bytes before the logo goes live.
    const ext = file.type === "image/png" ? "png" : "jpg";
    const pendingPath = `${organizationId}/pending/${crypto.randomUUID()}.${ext}`;
    const supabase = createClient();
    const { error: uploadError } = await supabase.storage
      .from(LOGO_BUCKET)
      .upload(pendingPath, file, { contentType: file.type, upsert: false });

    if (uploadError) {
      setLogoBusy(false);
      setLogoError(uploadError.message);
      return;
    }

    const result = await confirmOrganizationLogo(pendingPath);
    setLogoBusy(false);
    if (fileInput.current) fileInput.current.value = "";
    if (!result.ok) {
      setLogoError(result.error);
      return;
    }
    setMessage("Logo updated.");
    router.refresh();
  }

  async function handleRemove() {
    setLogoError(null);
    setMessage(null);
    setLogoBusy(true);
    const result = await removeOrganizationLogo();
    setLogoBusy(false);
    if (!result.ok) {
      setLogoError(result.error);
      return;
    }
    setMessage("Logo removed.");
    router.refresh();
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setDetailsError(null);
    setMessage(null);
    setSaving(true);
    const result = await updateBrandingDetails({ brandColor: color, addressLine: address });
    setSaving(false);
    if (!result.ok) {
      setDetailsError(result.error);
      return;
    }
    setMessage("Branding saved.");
    router.refresh();
  }

  return (
    <Card className="space-y-5">
      <div>
        <p className="text-sm font-medium">Branding</p>
        <p className="text-xs text-muted">
          Your logo and colour appear on employees&apos; payslips. With no logo, the payslip shows your organisation name
          in the brand colour.
        </p>
      </div>

      {message && (
        <p className="rounded-lg bg-status-green-bg px-3 py-2 text-sm text-status-green">{message}</p>
      )}

      <PayslipHeaderPreview
        organizationName={organizationName}
        brandColor={previewColor}
        logoUrl={initial.logoUrl}
        addressLine={address}
      />

      <div className="space-y-2">
        <Label htmlFor="logo">Logo</Label>
        <input
          ref={fileInput}
          id="logo"
          type="file"
          accept="image/png,image/jpeg"
          disabled={logoBusy}
          onChange={(e) => void handleFile(e.target.files?.[0])}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border file:border-border file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium hover:file:bg-background"
        />
        <p className="text-xs text-muted">
          PNG or JPEG, up to {MAX_LOGO_BYTES / 1024 / 1024} MB, at least 32×32 pixels. A transparent PNG works best.
        </p>
        {logoError && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{logoError}</p>
        )}
        <div className="flex items-center gap-3">
          {logoBusy && <span className="text-xs text-muted">Working…</span>}
          {initial.logoUrl && !logoBusy && (
            <Button type="button" variant="secondary" onClick={handleRemove}>
              Remove logo
            </Button>
          )}
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        {detailsError && (
          <p className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">{detailsError}</p>
        )}

        <div>
          <Label htmlFor="brandColor">Brand colour</Label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick brand colour"
              value={pickerValue}
              onChange={(e) => setColor(e.target.value.toUpperCase())}
              className="h-10 w-12 cursor-pointer rounded-lg border border-border bg-surface p-1"
            />
            <Input
              id="brandColor"
              value={color}
              placeholder={DEFAULT_BRAND_COLOR}
              maxLength={7}
              onChange={(e) => setColor(e.target.value)}
              className="max-w-[140px] font-mono"
            />
            {trimmedColor !== "" && (
              <Button type="button" variant="ghost" onClick={() => setColor("")}>
                Use default
              </Button>
            )}
          </div>
          {colorCheck?.ok && (
            <p className="mt-1 text-xs text-status-green">
              Readable with white text (contrast {colorCheck.ratio.toFixed(1)}:1).
            </p>
          )}
          {colorCheck && !colorCheck.ok && <p className="mt-1 text-xs text-status-red">{colorCheck.error}</p>}
          {!colorCheck && <p className="mt-1 text-xs text-muted">Using the default colour.</p>}
        </div>

        <div>
          <Label htmlFor="addressLine">Address / registration line</Label>
          <Input
            id="addressLine"
            value={address}
            maxLength={200}
            placeholder="e.g. P.O. Box 123-00100, Nairobi · Reg. No. CPR/2020/123456"
            onChange={(e) => setAddress(e.target.value)}
          />
          <p className="mt-1 text-xs text-muted">One line, printed in the payslip header.</p>
        </div>

        <Button type="submit" loading={saving} disabled={colorCheck != null && !colorCheck.ok}>
          Save branding
        </Button>
      </form>
    </Card>
  );
}
