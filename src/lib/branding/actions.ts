"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireProfile, requireRole } from "@/lib/auth/session";
import { checkBrandColor } from "./color";
import { checkTheme } from "./theme";
import { normalizeHex } from "./color";
import { checkLogoFile, logoContentType, logoPath, LOGO_BUCKET, otherLogoPath } from "./logo";

type ActionResult = { ok: true } | { ok: false; error: string };

const ADMIN_ROLES = ["org_admin", "hr_admin", "super_admin"] as const;
const MAX_ADDRESS_LENGTH = 200;

function refresh() {
  revalidatePath("/admin/settings");
}

/**
 * Change request 7 — the organisation's three theme colours. The readability
 * rules (checkTheme) are enforced here, server-side, not trusted from the form;
 * the database function then validates the format and writes + audits in one
 * transaction. An empty value resets that colour to the platform default.
 * revalidatePath("/", "layout") re-renders every page with the new colours.
 */
export async function updateThemeColors(input: {
  primary: string;
  secondary: string;
  accent: string;
}): Promise<{ ok: true } | { ok: false; error: string; fieldErrors?: Partial<Record<"primary" | "secondary" | "accent", string>> }> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);

  const check = checkTheme(input);
  if (!check.ok) {
    return { ok: false, error: "Some colours need changing before they can be saved.", fieldErrors: check.errors };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_organization_theme", {
    p_primary: normalizeHex(input.primary),
    p_secondary: normalizeHex(input.secondary),
    p_accent: normalizeHex(input.accent),
  });
  if (error) return { ok: false, error: error.message };

  refresh();
  revalidatePath("/", "layout");
  return { ok: true };
}

/** FR-BRD-03 — brand colour (contrast-checked) and the payslip address line. */
export async function updateBrandingDetails(input: {
  brandColor: string;
  addressLine: string;
}): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);

  const colorInput = input.brandColor.trim();
  let brandColor: string | null = null;
  if (colorInput !== "") {
    const check = checkBrandColor(colorInput);
    if (!check.ok) return { ok: false, error: check.error };
    brandColor = colorInput.startsWith("#") ? colorInput : `#${colorInput}`;
  }

  const addressLine = input.addressLine.trim();
  if (addressLine.length > MAX_ADDRESS_LENGTH) {
    return { ok: false, error: `The address line can be at most ${MAX_ADDRESS_LENGTH} characters.` };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_organization_branding", {
    p_brand_color: brandColor,
    p_address_line: addressLine === "" ? null : addressLine,
  });
  if (error) return { ok: false, error: error.message };

  refresh();
  return { ok: true };
}

/**
 * FR-BRD-02/05 — finish a logo upload. The browser has already put the file
 * at `{org}/pending/{id}.{ext}` (it can't go through a server action: the
 * default request limit is smaller than the 2 MB cap). Here the server reads
 * the real bytes, checks signature, size and dimensions, and only then writes
 * the final `{org}/logo.{png|jpg}` — so a rejected file can never replace a
 * good logo. Whatever happens, the pending file is removed.
 */
export async function confirmOrganizationLogo(pendingPath: string): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const orgId = requester.organization_id;

  if (!new RegExp(`^${orgId}/pending/[0-9a-f-]{36}\\.(png|jpg)$`).test(pendingPath)) {
    return { ok: false, error: "Invalid upload." };
  }

  const supabase = await createClient();
  const storage = supabase.storage.from(LOGO_BUCKET);

  const discardPending = () => storage.remove([pendingPath]);

  const { data: file, error: downloadError } = await storage.download(pendingPath);
  if (downloadError || !file) return { ok: false, error: "The uploaded file could not be read. Please try again." };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = checkLogoFile(bytes);
  if (!check.ok) {
    await discardPending();
    return { ok: false, error: check.error };
  }

  const finalPath = logoPath(orgId, check.info.type);
  const { error: uploadError } = await storage.upload(finalPath, bytes, {
    upsert: true,
    contentType: logoContentType(check.info.type),
    cacheControl: "3600",
  });
  await discardPending();
  if (uploadError) return { ok: false, error: uploadError.message };

  const { error: rpcError } = await supabase.rpc("set_organization_logo", { p_logo_path: finalPath });
  if (rpcError) return { ok: false, error: rpcError.message };

  // A PNG replacing a JPEG (or vice versa) leaves the old file behind.
  await storage.remove([otherLogoPath(orgId, check.info.type)]);

  refresh();
  return { ok: true };
}

/** FR-BRD-05 — remove the logo; payslips fall back to the organisation name. */
export async function removeOrganizationLogo(): Promise<ActionResult> {
  const requester = await requireProfile();
  requireRole(requester, [...ADMIN_ROLES]);
  const orgId = requester.organization_id;

  const supabase = await createClient();
  const { error } = await supabase.rpc("set_organization_logo", { p_logo_path: null });
  if (error) return { ok: false, error: error.message };

  await supabase.storage.from(LOGO_BUCKET).remove([logoPath(orgId, "png"), logoPath(orgId, "jpg")]);

  refresh();
  return { ok: true };
}
