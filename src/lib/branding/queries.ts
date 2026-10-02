import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database.types";
import { resolveBrandColor } from "./color";
import { LOGO_BUCKET, readImageInfo, type LogoType } from "./logo";

/**
 * Phase 22 — read an organisation's branding under the caller's RLS.
 * `brandColor` is always a valid colour (the default when none is saved);
 * `logoUrl` is a short-lived signed URL for on-screen preview only.
 */
export type OrganizationBranding = {
  name: string;
  brandColor: string;
  /** The raw saved value; null when the organisation uses the default. */
  savedBrandColor: string | null;
  addressLine: string | null;
  logoPath: string | null;
  logoUrl: string | null;
};

export async function getOrganizationBranding(
  supabase: SupabaseClient<Database>,
  organizationId: string,
): Promise<OrganizationBranding | null> {
  const { data } = await supabase
    .from("organizations")
    .select("name, logo_path, brand_color, address_line")
    .eq("id", organizationId)
    .maybeSingle();
  if (!data) return null;

  let logoUrl: string | null = null;
  if (data.logo_path) {
    const { data: signed } = await supabase.storage.from(LOGO_BUCKET).createSignedUrl(data.logo_path, 60 * 60);
    logoUrl = signed?.signedUrl ?? null; // a missing/unreadable file falls back to the text name
  }

  return {
    name: data.name,
    brandColor: resolveBrandColor(data.brand_color),
    savedBrandColor: data.brand_color,
    addressLine: data.address_line,
    logoPath: data.logo_path,
    logoUrl,
  };
}

/**
 * For the payslip generator (Phase 23): the logo's bytes and type, or null
 * when there is no logo or it can't be read — callers then draw the
 * organisation name in the brand colour instead of a broken image.
 */
export async function downloadOrganizationLogo(
  supabase: SupabaseClient<Database>,
  logoPath: string | null,
): Promise<{ bytes: Uint8Array; type: LogoType } | null> {
  if (!logoPath) return null;
  const { data, error } = await supabase.storage.from(LOGO_BUCKET).download(logoPath);
  if (error || !data) return null;
  const bytes = new Uint8Array(await data.arrayBuffer());
  const info = readImageInfo(bytes);
  return info ? { bytes, type: info.type } : null;
}
